#!/bin/bash
# Backups of the box's Postgres (docs/adr/0033), run by the `backup` service in compose. Same image as postgres
# (pg_dump and WAL-G are in it). Every day, once the hour BACKUP_HOUR_UTC has passed (default 21 = 02:30 IST):
#   1. pg_dump -Fc  ->  s3://<backups bucket>/pgdump/daily/nivasgo-YYYYMMDD.dump   (keep the newest 30)
#                       on the 1st of the month also  pgdump/monthly/nivasgo-YYYYMM.dump  (keep the newest 12)
#   2. wal-g backup-push (a base backup)  ->  walg/   (keep 8 full ones; with the WAL that postgres archives
#                       continuously (archive_command = wal-g wal-push) this is a 7-day point-in-time window)
# A box that was down or new catches up at once: when no dump is younger than 24 hours it runs immediately.
# Inside run_backup `set -e` is off (it runs in an `if`), so each step that matters ends in `|| return 1`.
# `backup.sh once` runs one backup now and exits (tests, restore drills). Logs carry names and counts only.
# Credentials: the instance role on AWS; AWS_ACCESS_KEY_ID/AWS_SECRET_ACCESS_KEY + AWS_ENDPOINT for MinIO locally.
set -euo pipefail

: "${PGHOST:=postgres}" "${PGUSER:=postgres}" "${PGDATABASE:=nivasgo}"
: "${BACKUP_BUCKET:?S3_BACKUPS_BUCKET}" "${BACKUP_HOUR_UTC:=21}" "${KEEP_DAILY:=30}" "${KEEP_MONTHLY:=12}" "${KEEP_BASE:=8}"
export PGHOST PGUSER PGDATABASE
# PGPASSWORD comes from the environment (compose).
bucket_root="s3://${BACKUP_BUCKET}"
walg_root="${bucket_root}/walg"
state=/tmp/backup-state
mkdir -p "$state"

log() { echo "[$(date -u +%Y-%m-%dT%H:%M:%SZ)] $*"; }
# wal-g storage tools address the bucket root (pgdump/...) or the WAL-G prefix (walg/...), chosen per call.
st() { WALG_S3_PREFIX="$bucket_root" wal-g st "$@"; }

newest_daily_age_hours() {
  local last
  last=$(st ls pgdump/daily/ 2>/dev/null | awk '/nivasgo-[0-9]{8}\.dump/ {print $NF}' | sort | tail -1)
  [ -n "$last" ] || { echo 9999; return; }
  local d=${last#nivasgo-}; d=${d%.dump}
  echo $(( ($(date -u +%s) - $(date -u -d "${d:0:4}-${d:4:2}-${d:6:2} 00:00:00" +%s)) / 3600 ))
}

prune() { # prefix, pattern, keep
  local keys
  keys=$(st ls "$1" 2>/dev/null | awk -v p="$2" '$NF ~ p {print $NF}' | sort -r | tail -n +$(($3 + 1)))
  for k in $keys; do st rm "$1$k"; log "removed old $1$k"; done
}

run_backup() {
  local day month tmp
  day=$(date -u +%Y%m%d); month=$(date -u +%Y%m)
  tmp=$(mktemp -d)
  trap 'rm -rf "$tmp"' RETURN
  log "pg_dump start"
  pg_dump -Fc --no-owner -f "$tmp/nivasgo.dump" || return 1
  st put "$tmp/nivasgo.dump" "pgdump/daily/nivasgo-${day}.dump" --force --no-compress --no-encrypt || return 1
  monthly=$(st ls pgdump/monthly/ 2>/dev/null || true)
  if [ "$(date -u +%d)" = 01 ] || [[ "$monthly" != *"nivasgo-${month}.dump"* ]]; then
    st put "$tmp/nivasgo.dump" "pgdump/monthly/nivasgo-${month}.dump" --force --no-compress --no-encrypt || return 1
  fi
  log "pg_dump uploaded ($(stat -c %s "$tmp/nivasgo.dump") bytes)"
  prune pgdump/daily/ 'nivasgo-[0-9]{8}\.dump' "$KEEP_DAILY"
  prune pgdump/monthly/ 'nivasgo-[0-9]{6}\.dump' "$KEEP_MONTHLY"
  # Base backup for point-in-time recovery; wal-g reads the data directory (mounted read-only here).
  WALG_S3_PREFIX="$walg_root" wal-g backup-push "${PGDATA:-/var/lib/postgresql/data/pgdata}" || return 1
  WALG_S3_PREFIX="$walg_root" wal-g delete retain FULL "$KEEP_BASE" --confirm || log "wal-g delete failed (kept everything)"
  date -u +%s > "$state/last_ok"
  log "backup done"
}

# Wait for the database, then loop.
until pg_isready -q; do sleep 5; done
if [ "${1:-}" = once ]; then run_backup; exit 0; fi
while true; do
  touch "$state/alive"
  hour=$(date -u +%-H)
  age=$(newest_daily_age_hours || echo 9999)
  today=$(date -u +%Y%m%d)
  if [ "$age" -ge 24 ] || { [ "$hour" -ge "$BACKUP_HOUR_UTC" ] && [ "$(cat "$state/done_day" 2>/dev/null || true)" != "$today" ] && [ "$age" -ge 12 ]; }; then
    if run_backup || { log "backup failed, retrying once in 60 seconds"; sleep 60; run_backup; }; then echo "$today" > "$state/done_day"; else log "backup FAILED, will retry in 15 minutes"; sleep 900; fi
  fi
  sleep 300
done
