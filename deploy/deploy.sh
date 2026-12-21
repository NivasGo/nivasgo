#!/bin/bash
# Deploys one release on this box (docs/adr/0033): `nivasgo-deploy <sha>` pulls the nivasgo/deploy image for <sha>,
# extracts it to /opt/nivasgo/releases/<sha> and runs THIS script from there.
#   1. fetch-env.sh: /opt/nivasgo/.env from SSM; every [required] variable of .env.example must have a value
#   2. clean the disk first (unused images, build cache, journal, rotated logs; never aborts for space), then pull
#      the images of <sha> from ECR (api, web, admin; tag = full commit SHA); build postgres if it changed
#   3. database: start postgres; first time only, create the migration login (db-setup); then migrate + login roles
#   4. docker compose up -d; wait until /api/health, /api/ready and the web and admin health checks answer
#   5. success: /opt/nivasgo/current -> releases/<sha>. Failure: the previous release is started again (its images
#      are still on the box or in ECR) and this script exits 1, so the pipeline step fails. Migrations are additive
#      (CLAUDE.md), so the previous release runs on the new schema; they are not undone.
# Rollback by hand or from the workflow = `nivasgo-deploy <older sha>`. Prints progress and names only, no secrets.
set -euo pipefail

sha=${1:?release sha}
here=$(cd "$(dirname "${BASH_SOURCE[0]}")" && pwd)
# shellcheck source=/dev/null
[ -f /etc/nivasgo/instance.env ] && { set -a; . /etc/nivasgo/instance.env; set +a; }
env_name=${NIVASGO_ENV:?NIVASGO_ENV (qa or prod)}
case "$env_name" in qa) app_env=staging ;; prod) app_env=production ;; *) echo "unknown environment $env_name"; exit 1 ;; esac
root=/opt/nivasgo
export NIVASGO_ENV_FILE=$root/.env
export REGISTRY_PREFIX="${NIVASGO_ECR_REGISTRY:?NIVASGO_ECR_REGISTRY}/"
step() { echo "[$(date -u +%H:%M:%S)] $*"; }

compose() { # <release dir> <tag> args...: the stack of that release at that image tag
  local dir=$1 tag=$2; shift 2
  (cd "$dir" && IMAGE_TAG=$tag docker compose -p nivasgo -f docker-compose.yml -f "compose.$env_name.yml" \
    --env-file "$NIVASGO_ENV_FILE" "$@")
}

wait_healthy() { # <release dir> <tag>
  local dir=$1 tag=$2 domain
  domain=$(sed -n "s/^SITE_DOMAIN=//p" "$NIVASGO_ENV_FILE" | tail -1 | tr -d "'")
  for _ in $(seq 1 60); do
    ok=yes
    for target in "$domain /api/health" "$domain /api/ready" "$domain /healthz" "admin.$domain /healthz"; do
      read -r host path <<<"$target"
      code=$(curl -sk -o /dev/null -w '%{http_code}' --resolve "$host:443:127.0.0.1" "https://$host$path" || true)
      [ "$code" = 200 ] || { ok=""; break; }
    done
    if [ -n "$ok" ]; then
      bad=$(compose "$dir" "$tag" ps --format '{{.Service}} {{.Health}}' | grep -E ' (unhealthy|starting)$' || true)
      [ -z "$bad" ] && return 0
    fi
    sleep 5
  done
  return 1
}

previous=$(basename "$(readlink -f "$root/current" 2>/dev/null || true)")
[ "$previous" = "$sha" ] && previous=$(cat "$root/previous" 2>/dev/null || true)
[ "$previous" = current ] && previous=""

step "environment from SSM"
"$here/fetch-env.sh" "$env_name"
# Required variables: those marked [required] in .env.example (a comment line holds the tag, the next line the name).
missing=$(awk '/\[required\]/ {want=1; next} /^[A-Z][A-Z0-9_]*=/ {if (want) {split($0, a, "="); print a[1]}; want=0; next} {if ($0 !~ /^#/) want=0}' "$here/.env.example" \
  | while read -r var; do grep -q "^$var='.\+'" "$NIVASGO_ENV_FILE" || echo "$var"; done)
if [ -n "$missing" ]; then echo "set these SSM parameters first: $(echo "$missing" | tr '\n' ' ')"; exit 1; fi
[ "$(sed -n "s/^APP_ENV='\(.*\)'/\1/p" "$NIVASGO_ENV_FILE")" = "$app_env" ] || { echo "APP_ENV must be $app_env on $env_name"; exit 1; }

step "journald cap"
# The system journal stays under 200 MB (also set in bootstrap.sh for new boxes).
install -d /etc/systemd/journald.conf.d
if ! grep -qs '^SystemMaxUse=200M' /etc/systemd/journald.conf.d/nivasgo.conf; then
  printf '[Journal]\nSystemMaxUse=200M\n' >/etc/systemd/journald.conf.d/nivasgo.conf
  systemctl restart systemd-journald
fi

step "disk cleanup before pull ($(df --output=pcent / | tail -1 | tr -d ' ') used)"
# Clean first, never abort: images no container uses (the running release keeps its own), build cache,
# the journal over its cap, rotated logs. A release needs ~2 GB of new images.
docker image prune -af >/dev/null || true
docker builder prune -af >/dev/null || true
journalctl --vacuum-size=200M >/dev/null 2>&1 || true
find /var/log -type f \( -name '*.gz' -o -name '*.[0-9]' \) -delete 2>/dev/null || true
apt-get clean >/dev/null 2>&1 || true
step "disk after cleanup: $(df --output=pcent / | tail -1 | tr -d ' ') used"

step "ECR login and pull $sha"
aws ecr get-login-password --region "$AWS_REGION" | docker login --username AWS --password-stdin "${NIVASGO_ECR_REGISTRY}" >/dev/null
compose "$here" "$sha" pull -q api web admin
compose "$here" "$sha" build -q postgres

rollback() {
  echo "DEPLOY FAILED for $sha"
  compose "$here" "$sha" logs --no-color --tail 40 api worker web admin caddy 2>&1 | cut -c1-200 || true
  if [ -n "$previous" ] && [ -d "$root/releases/$previous" ]; then
    step "rolling back to $previous"
    if compose "$root/releases/$previous" "$previous" up -d --no-build --remove-orphans && wait_healthy "$root/releases/$previous" "$previous"; then
      step "rolled back to $previous; $sha is NOT live"
    else
      echo "ROLLBACK to $previous did not become healthy either: look at the box (SSM Session Manager)"
    fi
  else
    echo "no previous release to roll back to"
  fi
  exit 1
}

trap rollback ERR
set -E
step "instance-metadata guard"
# Containers outside the "aws" network must not reach the instance role (imds-guard.sh); fail the deploy if the rule is missing.
install -m 0755 "$here/imds-guard.sh" /usr/local/sbin/nivasgo-imds-guard
systemctl restart nivasgo-imds-guard.service
iptables -C DOCKER-USER -d 169.254.169.254/32 ! -s 172.31.250.0/24 -j DROP

step "database"
compose "$here" "$sha" up -d --wait postgres
owner=$(compose "$here" "$sha" exec -T postgres psql -U postgres -d nivasgo -Atc \
  "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = 'nivasgo'")
if [ "$owner" != nivasgo_migrator ]; then
  step "first deploy: the migration login becomes the owner"
  compose "$here" "$sha" run --rm db-setup
fi
step "migrate and login roles"
compose "$here" "$sha" run --rm migrate
compose "$here" "$sha" run --rm db-roles
step "start"
compose "$here" "$sha" up -d --no-build --remove-orphans
step "wait for health"
wait_healthy "$here" "$sha"

trap - ERR
ln -sfn "releases/$sha" "$root/current.new" && mv -T "$root/current.new" "$root/current"
[ -n "$previous" ] && [ "$previous" != "$sha" ] && echo "$previous" > "$root/previous"
# Keep the last three releases' folders; images only for the containers of this release (a rollback pulls
# from ECR). A week of images, kept before, filled QA's root disk (7.5 GB of 19 GB, Dec 2026).
# shellcheck disable=SC2012 # release folders are sha names
ls -1dt "$root"/releases/*/ 2>/dev/null | tail -n +4 | xargs -r rm -rf
docker image prune -af >/dev/null
docker builder prune -af --filter "until=72h" >/dev/null
step "deployed $sha"
