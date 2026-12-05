# Backup and restore

## Targets

| Target                             | Value          | How it is met                                                                                                                                      |
| ---------------------------------- | -------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- |
| **RPO** (data we may lose)         | **15 minutes** | RDS point-in-time recovery from continuous WAL archiving (restorable to within about 5 minutes); daily AWS Backup snapshots as a second copy       |
| **RTO** (time to be serving again) | **4 hours**    | Restore a new instance from PITR or a snapshot (typically 20–60 min for our size), run the drill checks on it, point the services at it, re-deploy |

Both are proposals for launch. The restore drill measures the real numbers each quarter; record them in the
table at the end.

## What is backed up (infra/terraform)

- **Postgres (RDS, PostgreSQL 16 + PostGIS).**
  - Automated backups with point-in-time recovery: 14 days in production, 7 in staging.
  - AWS Backup daily snapshots at about 02:30 IST, kept 35 days, in their own vault.
  - Storage encrypted (KMS). Deletion protection on; a final snapshot is taken if the instance is ever deleted.
- **Files (AWS S3, ap-south-1, ADR 0030).**
  - `nivasgo-private`: versioning on, Object Lock enabled. The API puts every object under `files/`
    (processed documents, CCTV-check photos) in GOVERNANCE retention for `S3_LOCK_DAYS` (production 29,
    staging 7): it cannot be deleted or overwritten for good until then, even by the app.
  - Not locked: `raw/` (originals with EXIF/location are deleted straight after processing; ID-document
    PDFs are stored there too) and `photos/` (rejected photos are deleted at once). They are versioned,
    and a deleted or overwritten version is kept 1 day (`noncurrent_version_days`).
  - DPDP erasure of a locked file: hidden from the app at once; the locked version expires within a day
    of its lock ending, so up to `S3_LOCK_DAYS` + 1 days (to confirm with counsel).
  - `nivasgo-media` holds only approved photos, which can be re-derived from the private originals.
- **Not backed up on purpose.** Rate-limit events, idempotency keys and expired sessions: they are
  rebuilt or expire on their own.
- **Secrets.** In AWS Secrets Manager, which keeps versions. They are never in a database backup.

## Restore the database (production)

Decide first: **point in time** (a bad change, a deletion: pick a time just before it) or **latest**
(the instance is lost).

1. **Freeze writes if data is wrong:** pause the worker (ECS desired count 0) and switch
   `bookings.requests` and `payments.online` off (docs/runbooks/incident-and-breach.md, section 4).
2. **Restore to a new instance**, never over the old one:
   - AWS console: RDS, the instance, Actions, **Restore to point in time**. Or AWS Backup, the vault, the
     recovery point, **Restore**.
   - Same subnet group, security group, parameter group and KMS key; name it `nivasgo-prod-restore-<date>`.
3. **Run the drill checks** on the restored instance (below, with `SOURCE_DSN` pointing at it). They must pass.
4. **Point the services at it:**
   - Update `DATABASE_URL` (api and worker secrets) and `MIGRATION_DATABASE_URL` (api secret) to the new host.
   - Force a new deployment of api, worker and the scheduled jobs.
   - Run the migrate task (no-op if up to date).
5. **Check:** `/v1/health`, a search, an owner login, and today's payments against the gateway dashboard
   (reconciliation job).
6. **Payments after the restore point:** the reconciliation job re-fetches gateway payments and refunds.
   Check that every webhook received after the restore time is present; replay any missing ones from
   the gateway dashboard. The ledger is append-only, so nothing is double-counted (unique provider ids).
7. **Switch features back on**, resume the worker. Keep the old instance (stopped) for 7 days as evidence,
   then delete it with a final snapshot.

## Restore a deleted or overwritten file

The app role cannot list or delete versions. Use an administrator's own AWS identity with MFA
(the break-glass identity, set up with the AWS account; Terraform does not create it), never the task role.
CloudTrail records every call.

1. Find the versions: `aws s3api list-object-versions --bucket nivasgo-private --prefix files/<key>`.
2. If the newest entry is a delete marker, remove the marker:
   `aws s3api delete-object --bucket nivasgo-private --key files/<key> --version-id <marker id>`.
   For an overwrite, copy the good version back:
   `aws s3api copy-object --bucket nivasgo-private --key files/<key> --copy-source nivasgo-private/files/<key>?versionId=<id>`.
3. Check the `uploads` row still points to the key, and that the restore is not undoing an erasure
   request or a retention deletion (`audit_log`). Record what was restored and why in the incident log.
4. Removing a locked version before its date (only for a court order or a wrongly uploaded full Aadhaar)
   needs `s3:BypassGovernanceRetention` on the break-glass role and Srini's written OK.

## Resize the database

When `db-freeable-memory` (< 150 MB), `db-cpu-credits` (< 20) or `db-connections` (> 80% of max_connections)
alarms, move production from db.t4g.micro (1 GiB) to db.t4g.small (2 GiB, about USD 31 a month more,
`docs/ops/aws-cost-estimate.md`). Multi-AZ resizes the standby first and then fails over, so expect about a
minute of reconnects:

```bash
aws rds modify-db-instance --region ap-south-1 --db-instance-identifier nivasgo-production-db --db-instance-class db.t4g.small --apply-immediately
```

Then set `db_instance_class = "db.t4g.small"` in `production.tfvars` so the next `tofu plan` shows no change
(Terraform's `apply_immediately = false` would otherwise wait for the maintenance window). The connections
alarm follows the class automatically (`rds_max_connections` in `envs/production/main.tf`).

## Restore drill (quarterly, and after any restore)

`scripts/restore_drill/restore_drill.sh` restores a database into a scratch database, runs smoke checks
(`checks.sql`), prints how long each step took (the RTO for this size) and how old the newest record is
(the RPO actually achieved), then drops the scratch database.

What the checks prove:

- Every migration in the repo is present.
- The append-only triggers, the no-double-booking exclusion constraints, the masked-Aadhaar CHECK and
  PostGIS came back.
- Every table and view can be read.
- The money views compute.
- The least-privilege grants re-apply (when the roles exist).
- Every table has exactly the rows the source had (`EXPECTED_ROW_COUNTS`, made with `row_counts.sql` on the
  source while nothing writes to it). The report lists each table's count.

Any failure stops the drill with a non-zero exit code.

**Scheduled (GitHub Actions, `.github/workflows/restore-drill.yml`; monthly, on demand, and on PRs that change
the drill):** seeds the Docker stack, stops the API and worker, records row counts and dumps; deletes the
database volume and starts an empty Postgres; restores into `nivasgo` with the checks and the row-count
comparison; then starts the API and worker on the restored database and runs the whole Playwright suite. The
report (timings and row counts, no personal data) is in the job summary and the `ci-restore-drill` artifact.
Its first run found that a `pg_dump` alone can't be restored onto a new server: the `nivasgo_*` roles are
server-wide, so the API's grants fail. A logical backup is the dump **plus** `pg_dumpall --roles-only`
(`ROLES_FILE`); RDS snapshots and PITR keep roles, so the AWS path is not affected.
This proves the backup format and the restore path, on demo data; the quarterly staging/production drill below
proves it on real data and measures the real RTO.

**Locally** (against the dev database; read-only on the source):

```bash
MSYS_NO_PATHCONV=1 docker compose -f infra/docker-compose.yml run --rm --no-deps -T \
  -v "$(pwd -W)/scripts/restore_drill:/drill:ro" -v "$(pwd -W)/apps/api/db:/apidb:ro" \
  -e SOURCE_DSN=postgresql://postgres:postgres@db:5432/nivasgo \
  -e MIGRATIONS_DIR=/apidb/migrations -e GRANTS_FILE=/apidb/grants.sql \
  --entrypoint bash db /drill/restore_drill.sh
```

**Staging or production drill:**

1. Restore the latest PITR point to a new instance, as above (step 2), named `nivasgo-<env>-drill-<date>`.
2. From the bastion or an ECS one-off task using the `postgis/postgis:16` image, run the script with
   `SOURCE_DSN` set to the drill instance (owner credentials from Secrets Manager),
   `REPORT_FILE=/tmp/drill.json`, plus `MIGRATIONS_DIR` and `GRANTS_FILE` from the release. The drill
   instance takes no writes, so first run `row_counts.sql` on it into a file and pass it as
   `EXPECTED_ROW_COUNTS`.
3. Record the restore time from AWS (step 1) plus the script's `total_rto`, and `data_age_seconds_at_restore`
   (the RPO measured against the restore point you chose).
4. Delete the drill instance (no final snapshot).

## Drill log

| Date       | Environment | Source             | Restore (AWS) | Script total | Data age at restore point | Result | By     |
| ---------- | ----------- | ------------------ | ------------- | ------------ | ------------------------- | ------ | ------ |
| 2026-12-02 | local dev   | live dev DB (dump) | n/a           | 5 s          | 72 s                      | passed | Claude |
