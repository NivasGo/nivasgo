#!/bin/bash
# Restore the staging Postgres from a pg_dump custom-format file on stdin (backup-postgres.sh makes them):
#
#   aws s3 cp s3://<backup bucket>/postgres/<file>.dump - | bash infra/staging-box/restore-postgres.sh
#
# Run from the repo checkout (/opt/nivasgo/src), as root. It recreates the database empty, runs the one-time
# setup again (nivasgo_migrator owns the database; extensions; nivasgo.environment), then restores every
# object AS nivasgo_migrator, so later deploys can migrate it. Extensions come from the setup, not the dump.
# Then the stack starts and the login users are set. COMPOSE_PROJECT / ENV_FILE override the box defaults.
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash on Windows (local check) must not rewrite /tmp paths meant for the container
project=${COMPOSE_PROJECT:-nivasgo-staging}
envfile=${ENV_FILE:-/opt/nivasgo/staging.env}
compose=(docker compose -p "$project" -f infra/docker-compose.staging-box.yml --env-file "$envfile")
psql_su=("${compose[@]}" exec -T postgres psql -U postgres -v ON_ERROR_STOP=1 -q)

"${compose[@]}" exec -T postgres sh -c 'cat > /tmp/restore.dump'
"${compose[@]}" stop api worker web admin
"${psql_su[@]}" -d postgres -c "DROP DATABASE IF EXISTS nivasgo WITH (FORCE)" -c "CREATE DATABASE nivasgo"
"${compose[@]}" run --rm db-setup
# Everything except the extensions themselves (and their own tables, such as PostGIS spatial_ref_sys).
"${compose[@]}" exec -T postgres sh -c \
  "pg_restore -l /tmp/restore.dump | grep -v -e ' EXTENSION ' -e ' spatial_ref_sys ' > /tmp/restore.list"
"${compose[@]}" exec -T postgres pg_restore -U postgres -d nivasgo --no-owner --role=nivasgo_migrator \
  --exit-on-error -L /tmp/restore.list /tmp/restore.dump
"${compose[@]}" exec -T postgres rm -f /tmp/restore.dump /tmp/restore.list
"${compose[@]}" up -d
echo "restored; the login users are set by db-roles on start"
