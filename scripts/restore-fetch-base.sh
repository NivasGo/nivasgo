#!/bin/bash
# Runs INSIDE the postgres image for scripts/restore.sh --at: fetches the newest WAL-G base backup that finished
# before $AT into $PGDATA and writes the recovery settings (replay the WAL up to $AT, then promote).
# Needs WALG_S3_PREFIX (s3://<backups bucket>/walg), AT (a timestamp with a time zone) and PGDATA.
set -euo pipefail
mkdir -p "$PGDATA" && chown postgres:postgres "$PGDATA" && chmod 700 "$PGDATA"
at_utc=$(date -u -d "$AT" +%Y-%m-%dT%H:%M:%S)
base=$(wal-g backup-list --detail --json | grep -oE '"(backup_name|finish_time)": *"[^"]*"' \
  | sed -E 's/.*: *"([^"]*)"/\1/' | paste -d' ' - - | sort -k2 \
  | awk -v at="$at_utc" '{ if (substr($2, 1, 19) <= at) name = $1 } END { print name }')
[ -n "$base" ] || { echo "no base backup finished before $AT"; exit 1; }
echo "base backup $base"
gosu postgres env WALG_S3_PREFIX="$WALG_S3_PREFIX" wal-g backup-fetch "$PGDATA" "$base"
touch "$PGDATA/recovery.signal"
{
  echo "restore_command = 'wal-g wal-fetch %f %p'"
  echo "recovery_target_time = '$AT'"
  echo "recovery_target_action = promote"
  echo "archive_mode = off"
} >> "$PGDATA/postgresql.auto.conf"
chown -R postgres:postgres "$PGDATA"
