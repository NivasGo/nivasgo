#!/bin/bash
# Restore the NivasGo database from the backups bucket into a TARGET database (docs/adr/0033). Never into the
# running production database by accident: the target is always given, and must be empty or --force.
#
#   deploy/restore.sh --latest --into postgresql://user:pass@host:5432/dbname
#   deploy/restore.sh --at "2026-12-08 10:15:00+00" --into postgresql://...        # point in time (WAL-G)
#
#   --latest   the newest nightly pg_dump (pgdump/daily/)
#   --at TIME  point-in-time recovery: the latest WAL-G base backup before TIME, WAL replayed up to TIME in a
#              throwaway Postgres container, then dumped into the target (so a mistake of 10:14 can be undone
#              without touching the live database). TIME needs a time zone. Reach: 7 days.
#   --into URL the target database (must exist, be empty; --force pg_restore --clean on top of data)
#   --env-file FILE  variables as in /opt/nivasgo/.env (default /opt/nivasgo/.env): S3_BACKUPS_BUCKET, S3_REGION and,
#              for MinIO, S3_ENDPOINT_URL + S3_ACCESS_KEY_ID + S3_SECRET_ACCESS_KEY. On AWS the instance role is used.
#   --image IMG  the postgres image with pg_restore and wal-g (default nivasgo-postgres:16)
#   --network NET  the Docker network the target database is reachable on (default: the host network)
# Prints counts and names only, never data or passwords.
set -euo pipefail
export MSYS_NO_PATHCONV=1 # Git Bash on Windows would rewrite the container paths below

mode="" at="" into="" force="" envfile=/opt/nivasgo/.env image=nivasgo-postgres:16 network=host
while [ $# -gt 0 ]; do
  case "$1" in
    --latest) mode=latest ;;
    --at) mode=pitr; at=${2:?time}; shift ;;
    --into) into=${2:?target URL}; shift ;;
    --force) force=1 ;;
    --env-file) envfile=${2:?file}; shift ;;
    --image) image=${2:?image}; shift ;;
    --network) network=${2:?network}; shift ;;
    *) echo "unknown option $1"; exit 2 ;;
  esac
  shift
done
if [ -z "$mode" ] || [ -z "$into" ]; then sed -n 2,18p "$0"; exit 2; fi
[ -f "$envfile" ] || { echo "missing $envfile"; exit 1; }

# Read the few variables we need without sourcing the whole file (it holds secrets and may not be shell-safe).
getvar() { sed -n "s/^$1=//p" "$envfile" | tail -1 | sed "s/^['\"]//; s/['\"]$//"; }
bucket=$(getvar S3_BACKUPS_BUCKET); region=$(getvar S3_REGION); endpoint=$(getvar S3_ENDPOINT_URL)
[ -n "$bucket" ] || { echo "S3_BACKUPS_BUCKET is not set in $envfile"; exit 1; }
walg_env=(-e "AWS_REGION=${region:-ap-south-2}" -e WALG_COMPRESSION_METHOD=zstd)
if [ -n "$endpoint" ]; then
  walg_env+=(-e "AWS_ENDPOINT=$endpoint" -e AWS_S3_FORCE_PATH_STYLE=true
             -e "AWS_ACCESS_KEY_ID=$(getvar S3_ACCESS_KEY_ID)" -e "AWS_SECRET_ACCESS_KEY=$(getvar S3_SECRET_ACCESS_KEY)")
fi
step() { echo "[$(date -u +%H:%M:%S)] $*"; }
walg() { docker run --rm --network "$network" "${walg_env[@]}" "$@"; }

# The target must be empty unless --force.
tables=$(docker run --rm --network "$network" -e "T=$into" "$image" sh -c 'psql "$T" -Atc "select count(*) from pg_tables where schemaname = '"'public'"'"')
if [ "$tables" != 0 ] && [ -z "$force" ]; then
  echo "the target database already has $tables tables; use --force to restore over it"; exit 1
fi
clean=(); [ -n "$force" ] && clean=(--clean --if-exists)

restore_dump() { # dump file path (inside a docker volume dir) -> pg_restore into the target
  docker run --rm --network "$network" -e "T=$into" -v "$1:/dump:ro" "$image" \
    sh -c 'pg_restore --no-owner --no-privileges '"${clean[*]:-}"' -d "$T" /dump/nivasgo.dump'
}

work=$(mktemp -d); trap 'rm -rf "$work"' EXIT
work_host=$work; command -v cygpath >/dev/null 2>&1 && work_host=$(cygpath -m "$work")

if [ "$mode" = latest ]; then
  latest=$(walg -e "WALG_S3_PREFIX=s3://$bucket" "$image" wal-g st ls pgdump/daily/ | awk '/nivasgo-[0-9]{8}\.dump/ {print $NF}' | sort | tail -1)
  [ -n "$latest" ] || { echo "no nightly dump in s3://$bucket/pgdump/daily/"; exit 1; }
  step "restoring nightly dump $latest"
  docker run --rm --network "$network" "${walg_env[@]}" -e "WALG_S3_PREFIX=s3://$bucket" -v "$work_host:/out" "$image" \
    wal-g st get "pgdump/daily/$latest" /out/nivasgo.dump
  restore_dump "$work_host"
else
  step "point-in-time recovery to $at: base backup + WAL replay in a throwaway postgres"
  name="nivasgo-pitr-$$"
  docker volume create "$name" >/dev/null
  trap 'docker rm -f "$name" >/dev/null 2>&1 || true; docker volume rm -f "$name" >/dev/null 2>&1 || true; rm -rf "$work"' EXIT
  # 1. fetch the newest base backup older than TIME and write the recovery settings (deploy/restore-fetch-base.sh).
  here=$(cd "$(dirname "$0")" && (pwd -W 2>/dev/null || pwd))
  docker run --rm --network "$network" "${walg_env[@]}" -e "WALG_S3_PREFIX=s3://$bucket/walg" -e "AT=$at"     -e PGDATA=/var/lib/postgresql/data/pgdata -v "$name:/var/lib/postgresql/data"     -v "$here/restore-fetch-base.sh:/restore-fetch-base.sh:ro" --user root "$image" bash /restore-fetch-base.sh
  # 2. start it (no published port), wait until recovery is done, dump, restore into the target.
  docker run -d --name "$name" --network "$network" "${walg_env[@]}" -e "WALG_S3_PREFIX=s3://$bucket/walg" \
    -v "$name:/var/lib/postgresql/data" -e PGDATA=/var/lib/postgresql/data/pgdata "$image" postgres -c listen_addresses=localhost >/dev/null
  for _ in $(seq 1 120); do
    state=$(docker exec "$name" psql -U postgres -d nivasgo -Atc "select pg_is_in_recovery()" 2>/dev/null || true)
    [ "$state" = f ] && break
    sleep 3
  done
  [ "$state" = f ] || { echo "recovery did not finish"; docker logs --tail 20 "$name" | cut -c1-200; exit 1; }
  step "recovered; dumping"
  docker exec "$name" pg_dump -U postgres -Fc --no-owner -d nivasgo -f /tmp/nivasgo.dump
  docker cp "$name:/tmp/nivasgo.dump" "$work_host/nivasgo.dump"
  restore_dump "$work_host"
fi
count=$(docker run --rm --network "$network" -e "T=$into" "$image" sh -c 'psql "$T" -Atc "select count(*) from pg_tables where schemaname = '"'public'"'"')
step "restored: $count tables in the target"
