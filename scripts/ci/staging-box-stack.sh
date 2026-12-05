#!/bin/bash
# CI (job "Staging box stack") and local check of infra/docker-compose.staging-box.yml without a box: a
# throwaway self-signed certificate and env file for *.localtest.me (public DNS that answers 127.0.0.1), the
# whole stack up, then the same health wait as the box and the read-only smoke test. Then: an SMS lands in the
# Mailpit staging inbox, and after the superuser ("master") password changes a redeploy still migrates, because
# migrations run as nivasgo_migrator and nothing reads the master password after setup (as on RDS).
#
#   bash scripts/ci/staging-box-stack.sh <work dir> [https port, default 443]     # then: ... down
set -euo pipefail
work=${1:?work dir}
port=${2:-443}
mkdir -p "$work/tls"
work=$(cd "$work" && pwd)
work_host=$(cd "$work" && (pwd -W 2>/dev/null || pwd)) # Docker Desktop on Windows wants C:/...
domain=localtest.me
hosts="staging.$domain admin-staging.$domain api-staging.$domain files-staging.$domain mail-staging.$domain"
compose=(docker compose -p nivasgo-staging-ci -f infra/docker-compose.staging-box.yml --env-file "$work/staging.env")

if [ "${3:-}" = down ]; then
  "${compose[@]}" --profile tools down -v --remove-orphans
  exit 0
fi

san=$(for h in $hosts; do printf 'DNS:%s,' "$h"; done)
(cd "$work/tls" && MSYS_NO_PATHCONV=1 openssl req -x509 -newkey rsa:2048 -nodes -days 2 \
  -subj "/CN=staging.$domain" -addext "subjectAltName=${san%,}" -keyout origin-key.pem -out origin.pem 2>/dev/null)
chmod 644 "$work/tls/"*.pem # caddy runs as root in its container; throwaway key
rnd() { openssl rand -hex "$1"; }
origin=$(rnd 24)
cat > "$work/staging.env" <<CONF
STAGING_WEB_HOST='staging.$domain'
STAGING_ADMIN_HOST='admin-staging.$domain'
STAGING_API_HOST='api-staging.$domain'
STAGING_FILES_HOST='files-staging.$domain'
STAGING_MAIL_HOST='mail-staging.$domain'
POSTGRES_PASSWORD='$(rnd 24)'
MIGRATOR_DB_PASSWORD='$(rnd 24)'
API_DB_PASSWORD='$(rnd 24)'
WORKER_DB_PASSWORD='$(rnd 24)'
MINIO_ROOT_PASSWORD='$(rnd 24)'
APP_SECRET='$(rnd 32)'
JWT_KEYS='k1:$(rnd 32)'
TOTP_ENCRYPTION_KEY='$(openssl rand -base64 32)'
PAYMENTS_SIMULATED_SECRET='$(rnd 24)'
ORIGIN_SHARED_SECRET='$origin'
MAIL_UI_USER='nivasgo'
MAIL_UI_PASSWORD_HASH='$(docker run --rm caddy:2.11.9-alpine caddy hash-password --plaintext "$(rnd 8)")'
TLS_DIR='$work_host/tls'
HTTPS_PORT='$port'
CONF
[ -n "${GITHUB_ACTIONS:-}" ] && echo "::add-mask::$origin"

"${compose[@]}" build -q
"${compose[@]}" up -d --wait postgres
"${compose[@]}" run --rm db-setup # once per database, as the superuser (deploy-on-box.sh does the same)
"${compose[@]}" up -d --remove-orphans

curl_box() { # host path [extra curl args]
  curl -sk -o /dev/null -w '%{http_code}' --resolve "$1:$port:127.0.0.1" "${@:3}" "https://$1:$port$2" || true
}
wait_healthy() {
  ok=""
  for _ in $(seq 1 120); do
    ok=yes
    for pair in "api-staging.$domain /v1/health" "staging.$domain /healthz" "admin-staging.$domain /healthz"; do
      set -- $pair
      [ "$(curl_box "$1" "$2" -H "X-Origin-Auth: $origin")" = 200 ] || { ok=""; break; }
    done
    [ -n "$ok" ] && break
    sleep 5
  done
  if [ -z "$ok" ]; then
    "${compose[@]}" ps -a --format '{{.Service}} {{.State}} {{.ExitCode}} {{.Health}}'
    "${compose[@]}" logs --no-color --tail 60 migrate db-roles api worker web admin caddy
    exit 1
  fi
  echo "healthy through Caddy"
}
wait_healthy

for h in $hosts; do
  code=$(curl_box "$h" /)
  echo "$h without origin header: $code"
  [ "$code" = 403 ]
done
code=$(curl_box "mail-staging.$domain" / -H "X-Origin-Auth: $origin")
echo "mail with origin header, no password: $code"
[ "$code" = 401 ]

# Login users, not the superuser or the migrator: the API and worker started (they refuse otherwise in staging).
logins=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -tAc \
  "SELECT string_agg(DISTINCT usename, ',') FROM pg_stat_activity WHERE usename LIKE 'nivasgo_%_login'")
echo "connected: $logins"
[[ "$logins" == *nivasgo_api_login* ]]

"${compose[@]}" run --rm seed

export NODE_EXTRA_CA_CERTS="$work/tls/origin.pem"
sfx=""; [ "$port" = 443 ] || sfx=":$port"
API_URL="https://api-staging.$domain$sfx" WEB_URL="https://staging.$domain$sfx" ADMIN_URL="https://admin-staging.$domain$sfx" \
  SMOKE_ENV=staging SMOKE_NO_HTTP=1 ORIGIN_AUTH="$origin" node scripts/smoke.mjs


# Staging inbox: a login code for a made-up number arrives in Mailpit as "SMS to +91XXXXXX9999: ..." (the
# worker delivers it). The check reads the count of matching subjects only: no code, no full number.
code=$(curl_box "api-staging.$domain" /v1/auth/otp/request -X POST -H "X-Origin-Auth: $origin" \
  -H 'Content-Type: application/json' -d '{"phone": "+919000099999", "language": "en"}')
[ "$code" = 202 ] || { echo "OTP request answered $code"; exit 1; }
found=""
for _ in $(seq 1 30); do
  found=$("${compose[@]}" exec -T api python -c '
import json, urllib.request
q = urllib.request.quote("subject:\"SMS to +91XXXXXX9999\"")
r = json.load(urllib.request.urlopen("http://mailpit:8025/api/v1/search?query=" + q, timeout=5))
print(r["messages_count"])' || true)
  [ "${found:-0}" -gt 0 ] && break
  sleep 2
done
[ "${found:-0}" -gt 0 ] || { echo "no SMS in the Mailpit inbox"; exit 1; }
echo "staging inbox: SMS to +91XXXXXX9999 arrived in Mailpit"

# Restore drill (launch-plan.md): dump, restore with restore-postgres.sh, same data, owned by the migrator.
count_sql="SELECT (SELECT count(*) FROM properties) || '/' || (SELECT count(*) FROM users)"
before=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -tAc "$count_sql")
"${compose[@]}" exec -T postgres pg_dump -U postgres -d nivasgo -Fc > "$work/backup.dump"
COMPOSE_PROJECT=nivasgo-staging-ci ENV_FILE="$work_host/staging.env" bash infra/staging-box/restore-postgres.sh   < "$work/backup.dump"
wait_healthy
after=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -tAc "$count_sql")
echo "restore drill: properties/users before $before, after $after"
[ "$before" = "$after" ]

# The master password changes (RDS rotates it on its own). A redeploy must not need it: staging.env keeps
# the old, now wrong POSTGRES_PASSWORD, and migrate + login roles run as nivasgo_migrator.
"${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -qc "ALTER ROLE postgres PASSWORD '$(rnd 24)'" \
  >/dev/null
"${compose[@]}" up -d --force-recreate migrate db-roles api worker
wait_healthy
exits=$("${compose[@]}" ps -a --format '{{.Service}} {{.ExitCode}}' | grep -E '^(migrate|db-roles) ')
echo "$exits"
[ "$(echo "$exits" | grep -c ' 0$')" = 2 ] || { echo "migrate or db-roles failed after the master password changed"; exit 1; }
# Every table belongs to the migrator, except extension tables (PostGIS spatial_ref_sys stays with postgis).
foreign=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -tAc \
  "SELECT count(*) FROM pg_tables t WHERE schemaname = 'public' AND tableowner <> 'nivasgo_migrator'
     AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = format('public.%I', t.tablename)::regclass
                     AND d.deptype = 'e')")
[ "$foreign" = 0 ] || { echo "$foreign tables not owned by nivasgo_migrator"; exit 1; }
echo "redeploy after a master password change: migrate + login roles ok, API healthy"
