#!/bin/bash
# CI (job "Deploy stack") and local check of deploy/: the whole box stack from source with deploy/compose.local.yml
# (real Caddy with its own CA on nivasgo.localhost, MinIO, Mailpit), run with the QA rules (APP_ENV=staging): the
# API and worker connect as their least-privilege logins or refuse to start. Then the checks a deploy makes:
# health through Caddy, the routing split (/api/* -> API, the rest -> web), headers, the seed, the smoke test.
#
#   bash scripts/ci/deploy-stack.sh           # up and check
#   bash scripts/ci/deploy-stack.sh down      # tear down, volumes included
set -euo pipefail
domain=nivasgo.localhost
export APP_ENV=staging
compose=(docker compose -p nivasgo-deploy-ci -f deploy/docker-compose.yml -f deploy/compose.local.yml)

if [ "${1:-}" = down ]; then
  "${compose[@]}" --profile tools down -v --remove-orphans
  exit 0
fi

"${compose[@]}" build -q
"${compose[@]}" up -d --wait postgres
owner=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -Atc \
  "SELECT pg_get_userbyid(datdba) FROM pg_database WHERE datname = 'nivasgo'")
if [ "$owner" != nivasgo_migrator ]; then "${compose[@]}" run --rm db-setup; fi
"${compose[@]}" up -d --wait --remove-orphans || {
  "${compose[@]}" ps -a --format '{{.Service}} {{.State}} {{.ExitCode}} {{.Health}}'
  "${compose[@]}" logs --no-color --tail 60 migrate db-roles api worker web admin caddy
  exit 1
}

code() { # host path [curl args]: HTTP status through Caddy
  curl -sk -o /dev/null -w '%{http_code}' --resolve "$1:443:127.0.0.1" "${@:3}" "https://$1$2" || true
}
expect() { # description, expected status, host, path
  got=$(code "$3" "$4")
  echo "$1: $got"
  [ "$got" = "$2" ] || { echo "expected $2"; exit 1; }
}
expect "api liveness (/api/health)" 200 $domain /api/health
expect "api readiness (/api/ready: database + storage)" 200 $domain /api/ready
expect "api through the prefix (/api/v1/public/cities)" 200 $domain /api/v1/public/cities
expect "web (/healthz)" 200 $domain /healthz
expect "web home" 200 $domain /
expect "web's own /api/localities stays with the web app" 200 $domain "/api/localities?q=hit"
expect "unknown /api path is the web app's 404, not the API" 404 $domain /api/nothing-here
expect "admin (/healthz)" 200 admin.$domain /healthz
headers=$(curl -skI --resolve "$domain:443:127.0.0.1" "https://$domain/" | tr -d '\r')
grep -qi '^strict-transport-security:' <<<"$headers" || { echo "no HSTS header"; exit 1; }
redirect=$(curl -skI --resolve "$domain:80:127.0.0.1" "http://$domain/" | head -1)
grep -q ' 308 ' <<<"$redirect" || { echo "http does not redirect to https"; exit 1; }
# Pay links (/pay/<token>) and invite links (/i/<token>): no-referrer on the pages and the API, and the token in no log line (Caddy's access log,
# the API's, the web's). A made-up token of the real shape: masking goes by the path, not by whether it is valid.
tok="Zq7CiLeakCheck$(date +%s)xY"
for path in "/pay/$tok?lang=te" "/pay/$tok/upi?start=1&lang=en" "/api/v1/pay/$tok" "/api/v1/pay/$tok/upi" \
  "/i/$tok" "/api/v1/invite-links/$tok"; do
  policy=$(curl -skI --resolve "$domain:443:127.0.0.1" -H "Referer: https://$domain/pay/$tok" "https://$domain$path" \
    | tr -d '\r' | grep -i '^referrer-policy:' || true)
  echo "$path -> ${policy:-no Referrer-Policy}" | sed "s/$tok/<token>/g"
  [ "$(tr '[:upper:]' '[:lower:]' <<<"$policy")" = "referrer-policy: no-referrer" ] || { echo "expected no-referrer"; exit 1; }
done
code $domain "/api/v1/pay/$tok/pay-by-upi" -X POST >/dev/null
code $domain "/login?next=%2Fi%2F$tok" >/dev/null  # the invite page's Log in keeps the link in ?next=
sleep 2
stack_logs=$("${compose[@]}" logs --no-color 2>&1)
if grep -qF "$tok" <<<"$stack_logs"; then echo "a pay-link token reached the logs"; exit 1; fi
grep -qF '/pay/[REDACTED]' <<<"$stack_logs" || { echo "the access log did not record the masked pay-link path"; exit 1; }
grep -qF '/i/[REDACTED]' <<<"$stack_logs" || { echo "the access log did not record the masked invite path"; exit 1; }
echo "pay-link token in no log line; access log keeps /pay/[REDACTED]"

logins=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -tAc \
  "SELECT string_agg(DISTINCT usename, ',') FROM pg_stat_activity WHERE usename LIKE 'nivasgo_%_login'")
echo "database logins in use: $logins"
[[ "$logins" == *nivasgo_api_login* ]]

# Instance-metadata guard (deploy/imds-guard.sh): containers outside the "aws" network must not reach
# 169.254.169.254, the EC2 instance role's credentials. Run on the Docker host's network from a privileged helper
# container (no sudo needed), twice to show it is idempotent, then count the packets the DROP rule catches:
# web must be dropped, api must not be.
guard() { MSYS_NO_PATHCONV=1 docker run --rm --privileged --net=host -v "$PWD/deploy/imds-guard.sh:/g.sh:ro" alpine:3.21   sh -c "apk add -q iptables >/dev/null 2>&1; sh /g.sh && sh /g.sh && $1"; }
dropped() { guard "iptables -L DOCKER-USER -v -n -x | grep DROP | grep 169.254.169.254" | awk '{print $1}' | head -1; }
rules=$(guard "iptables -S DOCKER-USER | grep -c 169.254.169.254")
echo "guard rule: $(guard 'iptables -S DOCKER-USER | grep 169.254.169.254')"
[ "$rules" = 1 ]
api_src=$("${compose[@]}" exec -T api python -c "import socket;s=socket.socket(socket.AF_INET,socket.SOCK_DGRAM);s.connect(('169.254.169.254',80));print(s.getsockname()[0])")
echo "api leaves through $api_src"
[[ "$api_src" == 172.31.250.* ]]
probe_api='import socket;s=socket.socket();s.settimeout(3)
try: s.connect(("169.254.169.254",80))
except Exception: pass'
probe_web='const s=require("net").connect(80,"169.254.169.254");s.setTimeout(3000,()=>process.exit(0));s.on("error",()=>process.exit(0));s.on("connect",()=>process.exit(0))'
before=$(dropped)
"${compose[@]}" exec -T api python -c "$probe_api"
after_api=$(dropped)
"${compose[@]}" exec -T web node -e "$probe_web"
after_web=$(dropped)
echo "dropped packets: start $before, after api probe $after_api, after web probe $after_web"
[ "$after_api" = "$before" ] && [ "$after_web" -gt "$before" ]

# Backup round trip: one backup now (pg_dump + WAL-G base backup to MinIO), then the latest dump restored into a
# new database with deploy/restore.sh, same table count as the live database.
MSYS_NO_PATHCONV=1 "${compose[@]}" exec -T backup /backup/backup.sh once | grep -E '^\[' | tail -2
"${compose[@]}" exec -T postgres psql -U postgres -Atc "DROP DATABASE IF EXISTS restore_check" -c "CREATE DATABASE restore_check" >/dev/null
envfile=$(mktemp)
printf 'S3_BACKUPS_BUCKET=nivasgo-local-backups
S3_REGION=us-east-1
S3_ENDPOINT_URL=http://minio:9000
S3_ACCESS_KEY_ID=nivasgo
S3_SECRET_ACCESS_KEY=nivasgo-local-secret
' > "$envfile"
bash deploy/restore.sh --latest --into postgresql://postgres:postgres@postgres:5432/restore_check --env-file "$envfile"   --network nivasgo-deploy-ci_box --image nivasgo-postgres:16
rm -f "$envfile"
live=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
restored=$("${compose[@]}" exec -T postgres psql -U postgres -d restore_check -Atc "SELECT count(*) FROM pg_tables WHERE schemaname = 'public'")
echo "tables: live $live, restored $restored"
[ "$live" = "$restored" ] && [ "$live" -gt 50 ]
echo "deploy stack ok"
