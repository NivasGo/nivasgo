#!/bin/bash
# Runs ON the staging box, as root, from `pnpm staging:deploy` (scripts/staging-box-deploy.mjs, over SSM Run
# Command; there is no SSH). Deploys one commit of main:
#   checkout <sha> -> build images -> database setup (once) -> migrate + login roles -> start ->
#   wait for health through Caddy -> seed demo data (no-op once present) -> install the daily backup timer -> prune old images.
# Prints progress lines only: no secrets, no environment dumps.
set -euo pipefail
sha=${1:?commit sha}
repo=https://github.com/NivasGo/nivasgo.git
src=/opt/nivasgo/src
envfile=/opt/nivasgo/staging.env
compose=(docker compose -p nivasgo-staging -f infra/docker-compose.staging-box.yml --env-file "$envfile")

step() { echo "[$(date -u +%H:%M:%S)] $*"; }

[ -f "$envfile" ] || { echo "missing $envfile (infra/staging-box/new-env.sh)"; exit 1; }
[ "$(stat -c %a "$envfile")" = 600 ] || { echo "$envfile must be mode 600"; exit 1; }
for f in origin.pem origin-key.pem; do
  [ -f "/opt/nivasgo/tls/$f" ] || { echo "missing /opt/nivasgo/tls/$f (Cloudflare Origin CA certificate)"; exit 1; }
done

# Building the Next apps next to the running stack needs more than 8 GiB at peak: 4 GiB of swap, once.
if [[ "$(swapon --show=NAME --noheadings)" != *"/swapfile"* ]]; then
  step "adding 4 GiB swap"
  fallocate -l 4G /swapfile && chmod 600 /swapfile && mkswap -q /swapfile && swapon /swapfile
  grep -q '^/swapfile' /etc/fstab || echo '/swapfile none swap sw 0 0' >> /etc/fstab
fi

step "checkout $sha"
[ -d "$src/.git" ] || git clone -q "$repo" "$src"
cd "$src"
git fetch -q origin main
git checkout -q --detach "$sha"

step "build"
"${compose[@]}" build --pull -q

# Once per database, as the postgres superuser: the migration login (nivasgo_migrator) becomes the owner.
# Every later deploy migrates as nivasgo_migrator and never uses the superuser password (as on RDS).
"${compose[@]}" up -d --wait postgres
owner=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -Atc \
  "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = 'nivasgo'")
if [ "$owner" != nivasgo_migrator ]; then
  step "database setup (once): nivasgo_migrator owns the database"
  "${compose[@]}" run --rm db-setup
fi

step "migrate, login roles, start"
"${compose[@]}" up -d --remove-orphans

step "wait for health (through Caddy, as Cloudflare would call it)"
set -a; . "$envfile"; set +a
ok=""
for _ in $(seq 1 90); do
  ok=yes
  for pair in "$STAGING_API_HOST /v1/health" "$STAGING_WEB_HOST /healthz" "$STAGING_ADMIN_HOST /healthz"; do
    set -- $pair
    code=$(curl -sk -o /dev/null -w '%{http_code}' --resolve "$1:443:127.0.0.1" \
      -H "X-Origin-Auth: $ORIGIN_SHARED_SECRET" "https://$1$2" || true)
    [ "$code" = 200 ] || { ok=""; break; }
  done
  [ -n "$ok" ] && break
  sleep 5
done
if [ -z "$ok" ]; then
  echo "not healthy after 7.5 minutes"
  "${compose[@]}" ps --format '{{.Service}} {{.State}} {{.Health}}'
  "${compose[@]}" logs --no-color --tail 40 migrate db-roles api worker web admin caddy
  exit 1
fi
# Without the origin header the box answers 403 (only Cloudflare adds it).
code=$(curl -sk -o /dev/null -w '%{http_code}' --resolve "$STAGING_WEB_HOST:443:127.0.0.1" "https://$STAGING_WEB_HOST/")
[ "$code" = 403 ] || { echo "expected 403 without X-Origin-Auth, got $code"; exit 1; }

step "seed demo data (no-op once present)"
"${compose[@]}" run --rm seed

step "daily backup timer"
install -m 0644 infra/staging-box/nivasgo-pg-backup.service infra/staging-box/nivasgo-pg-backup.timer /etc/systemd/system/
systemctl daemon-reload
systemctl enable --now nivasgo-pg-backup.timer >/dev/null

docker image prune -f >/dev/null
echo "$sha" > /opt/nivasgo/DEPLOYED
step "deployed $sha"
