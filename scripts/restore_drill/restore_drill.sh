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
#   ROLES_FILE        `pg_dumpall --roles-only` output, applied to the target server before the restore (a
#                     wiped server has none of the nivasgo_* roles; pg_dump doesn't carry them). Roles that
#                     already exist there (the bootstrap superuser, or a role restored earlier) are skipped.
#   SCRATCH_DB        name of the database to restore into (default nivasgo_drill_<time>); it must not exist.
#                     The scheduled drill restores into `nivasgo` on a wiped server and runs the e2e suite on it.
#   EXPECTED_ROW_COUNTS  a `table|count` file from row_counts.sql on a quiet source: every table's row count
#                     in the restored copy must match it exactly (missing or extra tables fail too)
#   KEEP=1            keep the scratch database for inspection
#   REPORT_FILE       where to write the JSON report (default: stdout only)
set -euo pipefail

here="$(cd "$(dirname "$0")" && pwd)"
stamp="$(date -u +%Y%m%d%H%M%S)"
scratch="${SCRATCH_DB:-nivasgo_drill_${stamp}}"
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

# 2. Roles first (server-wide; not in a pg_dump), then the database.
if [[ -n "${ROLES_FILE:-}" ]]; then
  log "restoring roles"
  existing=$(psql "$admin_dsn" -Atc "SELECT string_agg(quote_ident(rolname), '|') FROM pg_roles")
  # Drop the statements for roles the server already has; everything else must apply cleanly.
  grep -vE "^(CREATE|ALTER) ROLE (${existing//|/|})( |;)" "$ROLES_FILE"     | psql "$admin_dsn" -v ON_ERROR_STOP=1 -q > /dev/null
fi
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

# 5. Row count of every table, compared with the source's when given.
psql "$scratch_dsn" -v ON_ERROR_STOP=1 -q -At -f "$here/row_counts.sql" > "$work/rows.txt"
if [[ -n "${EXPECTED_ROW_COUNTS:-}" ]]; then
  if ! diff <(sort "$EXPECTED_ROW_COUNTS") <(sort "$work/rows.txt") > "$work/rows.diff"; then
    log "row counts differ from the source (< source, > restored):"
    cat "$work/rows.diff" >&2
    fail "row counts differ"
  fi
  log "row counts match the source for all $(wc -l < "$work/rows.txt" | tr -d ' ') tables"
fi
row_counts_json=$(awk -F'|' 'BEGIN { printf "{" } { printf "%s\"%s\": %s", (NR > 1 ? ", " : ""), $1, $2 } END { printf "}" }' "$work/rows.txt")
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
  "row_counts_compared": $([[ -n "${EXPECTED_ROW_COUNTS:-}" ]] && echo true || echo false),
  "row_counts": $row_counts_json,
  "checks": "passed"
}
JSON
)
echo "$report"
[[ -n "${REPORT_FILE:-}" ]] && echo "$report" > "$REPORT_FILE"
log "passed in $((t_checked - t_start)) s"
