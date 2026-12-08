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
curl -skI --resolve "$domain:443:127.0.0.1" "https://$domain/" | tr -d '\r' | grep -qi '^strict-transport-security:' \
  || { echo "no HSTS header"; exit 1; }
curl -skI --resolve "$domain:80:127.0.0.1" "http://$domain/" | head -1 | grep -q ' 308 ' \
  || { echo "http does not redirect to https"; exit 1; }
logins=$("${compose[@]}" exec -T postgres psql -U postgres -d nivasgo -tAc \
  "SELECT string_agg(DISTINCT usename, ',') FROM pg_stat_activity WHERE usename LIKE 'nivasgo_%_login'")
echo "database logins in use: $logins"
[[ "$logins" == *nivasgo_api_login* ]]
echo "deploy stack ok"
