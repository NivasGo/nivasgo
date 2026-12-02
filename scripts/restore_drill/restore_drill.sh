#!/usr/bin/env bash
# Restore drill (docs/runbooks/backup-and-restore.md): restore a NivasGo database into a scratch database,
# run smoke checks, report how long it took (RTO) and how old the newest data is (RPO), then drop it.
#
# Runs anywhere with the PostgreSQL 16 client (pg_dump, pg_restore, psql), e.g. the postgis/postgis:16
# image. Nothing here writes to the source database.
#
#   SOURCE_DSN        database to back up now (e.g. an RDS instance restored to a point in time), or
#   DUMP_FILE         an existing `pg_dump -Fc` file to restore instead
#   TARGET_ADMIN_DSN  server for the scratch database (connects to its "postgres" database); default: the
#                     source server
#   MIGRATIONS_DIR    apps/api/db/migrations, to check every migration is in the restored copy (optional)
#   GRANTS_FILE       apps/api/db/grants.sql, re-applied when the roles exist on the target (optional)
#   KEEP=1            keep the scratch database for inspection
#   REPORT_FILE       where to write the JSON report (default: stdout only)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
stamp="$(date -u +%Y%m%d%H%M%S)"
scratch="nivasgo_drill_${stamp}"
work="$(mktemp -d)"
trap 'rm -rf "$work"' EXIT

now() { date +%s; }
log() { printf '[drill %s] %s\n' "$(date -u +%H:%M:%S)" "$*" >&2; }
fail() { log "FAILED: $*"; exit 1; }

[[ -n "${SOURCE_DSN:-}" || -n "${DUMP_FILE:-}" ]] || fail "set SOURCE_DSN or DUMP_FILE"
admin_dsn="${TARGET_ADMIN_DSN:-}"
if [[ -z "$admin_dsn" ]]; then
  [[ -n "${SOURCE_DSN:-}" ]] || fail "set TARGET_ADMIN_DSN when restoring from DUMP_FILE"
  # Same server as the source: swap only the database name (keeps host, user and password).
  admin_dsn="${SOURCE_DSN%/*}/postgres"
fi
scratch_dsn="${admin_dsn%/*}/${scratch}"

t_start=$(now)

# 1. Backup (or reuse a dump).
if [[ -n "${DUMP_FILE:-}" ]]; then
  dump="$DUMP_FILE"
  log "using dump $dump"
  t_dumped=$(now)
else
  dump="$work/nivasgo.dump"
  log "dumping source"
  pg_dump --format=custom --no-owner --no-privileges --file="$dump" "$SOURCE_DSN"
  t_dumped=$(now)
fi
dump_bytes=$(wc -c < "$dump" | tr -d ' ')

# 2. Restore into a fresh scratch database.
log "creating scratch database $scratch"
psql "$admin_dsn" -v ON_ERROR_STOP=1 -qc "CREATE DATABASE \"$scratch\""
cleanup_db() {
  if [[ "${KEEP:-0}" != "1" ]]; then
    psql "$admin_dsn" -qc "DROP DATABASE IF EXISTS \"$scratch\" WITH (FORCE)" >/dev/null 2>&1 || true
  else
    log "kept $scratch"
  fi
}
trap 'cleanup_db; rm -rf "$work"' EXIT
log "restoring"
pg_restore --no-owner --no-privileges --exit-on-error --jobs=4 --dbname="$scratch_dsn" "$dump"
t_restored=$(now)

# 3. Least-privilege grants, when the group roles exist on this server.
if [[ -n "${GRANTS_FILE:-}" ]] && \
   [[ "$(psql "$scratch_dsn" -Atc "SELECT count(*) FROM pg_roles WHERE rolname IN ('nivasgo_api','nivasgo_worker','nivasgo_reporting')")" == "3" ]]; then
  log "re-applying grants"
  psql "$scratch_dsn" -v ON_ERROR_STOP=1 -q -f "$GRANTS_FILE"
fi

# 4. Smoke checks.
expected_migrations=0
latest_migration=""
if [[ -n "${MIGRATIONS_DIR:-}" ]]; then
  expected_migrations=$(find "$MIGRATIONS_DIR" -maxdepth 1 -name '*.sql' | wc -l | tr -d ' ')
  latest_migration=$(find "$MIGRATIONS_DIR" -maxdepth 1 -name '*.sql' -exec basename {} \; | sort | tail -1)
fi
log "running smoke checks"
psql "$scratch_dsn" -v ON_ERROR_STOP=1 -q -At \
  -v expected_migrations="$expected_migrations" -v latest_migration="$latest_migration" \
  -f "$here/checks.sql" > "$work/checks.out"
t_checked=$(now)

newest=$(grep '^newest|' "$work/checks.out" | cut -d'|' -f2)
data_age=$(grep '^data_age_seconds|' "$work/checks.out" | cut -d'|' -f2)
tables=$(grep '^tables|' "$work/checks.out" | cut -d'|' -f2)
rows=$(grep '^rows|' "$work/checks.out" | cut -d'|' -f2)

report=$(cat <<JSON
{
  "scratch_database": "$scratch",
  "dump_bytes": $dump_bytes,
  "seconds": {
    "backup": $((t_dumped - t_start)),
    "restore": $((t_restored - t_dumped)),
    "checks": $((t_checked - t_restored)),
    "total_rto": $((t_checked - t_start))
  },
  "newest_record_utc": "$newest",
  "data_age_seconds_at_restore": ${data_age:-null},
  "tables": $tables,
  "rows": $rows,
  "checks": "passed"
}
JSON
)
echo "$report"
[[ -n "${REPORT_FILE:-}" ]] && echo "$report" > "$REPORT_FILE"
log "passed in $((t_checked - t_start)) s"
