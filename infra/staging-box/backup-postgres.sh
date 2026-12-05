#!/bin/bash
# Daily logical backup of the staging Postgres to S3 (nivasgo-staging-box-backups-*, envs/staging-box): run by
# nivasgo-pg-backup.timer at 02:00 IST. pg_dump custom format, streamed (nothing written to the disk), server-
# side encrypted. The instance role may put and read objects but never delete them; the bucket keeps 14 days.
# Restore: launch-plan.md, "Staging box: restore the database".
set -euo pipefail
cd /opt/nivasgo/src
set -a; . /opt/nivasgo/staging.env; set +a
key="postgres/nivasgo-$(date -u +%Y-%m-%dT%H%MZ).dump"
docker compose -p nivasgo-staging -f infra/docker-compose.staging-box.yml --env-file /opt/nivasgo/staging.env \
  exec -T postgres pg_dump -U postgres -d nivasgo -Fc \
  | docker run --rm -i --network host amazon/aws-cli:2.43.3 \
      s3 cp - "s3://$BACKUP_BUCKET/$key" --sse AES256 --region ap-south-1 --only-show-errors
echo "backup ok: s3://$BACKUP_BUCKET/$key"
