> **Superseded by [ADR 0033](../adr/0033-aws-ec2-compose-hosting.md) and `docs/deploy/README.md`:** the staging box and its scripts (`infra/staging-box`, `pnpm staging:deploy`) are gone; QA and PROD run from `deploy/`. Kept for the launch checklist items that still apply.

# Launch plan: staging box now, production 3–4 weeks before launch

Decision: ADR 0030 (2026-12-04). Costs: `docs/ops/aws-cost-estimate.md`. Everything here is done by Srini (or
with Srini's OK) in AWS and Cloudflare. Claude writes and validates the Terraform but never applies it.

**Launch day = L.** Production exists from L−28 to L−21 days. No real user (owner, resident, tenant or
officer) touches production before every box in "Dress rehearsal" is ticked.

## Phase 0 — now until L−4 weeks: staging on one EC2 box

Staging is one EC2 instance in ap-south-1 running the compose stack (`infra/terraform/envs/staging-box`).
It holds **demo data only**: seed data, test phone numbers, demo photos. No real resident, owner or ID
document ever goes on it.

- [ ] AWS account for NivasGo (AISPL, India billing), root user with MFA, an admin IAM Identity Center user
      for Srini, a **budget alarm at USD 60 a month** for this phase.
- [ ] Remote state bucket for Terraform in ap-south-1 (versioned, encrypted), as in `infra/terraform/README.md`.
- [ ] `tofu apply` in `envs/staging-box` (`staging-box.tfvars` from the example; `CLOUDFLARE_API_TOKEN` in the
      environment). It creates:
  - **Instance:** t4g.large (8 GiB, arm64), or t3a.large if the arm64 images are not ready. 40 GB gp3,
    encrypted. One Elastic IP.
  - **Access:** a security group with 443 from Cloudflare's IPv4 ranges only. No SSH; shell access is
    `aws ssm start-session` (the `shell` output).
  - **Maintenance:** a daily snapshot at 02:30 IST, 7 kept. Automatic OS security updates, with a reboot at
    03:30 IST when needed. Docker logs rotate at 10 MB × 5.
  - **Logs:** the CloudWatch agent ships container and OS logs to `/nivasgo/staging-box`, kept 180 days.
  - **Recovery and DNS:** an auto-recover alarm, and proxied Cloudflare DNS records for the staging hostnames.
- [ ] Check the box: `cloud-init status` says done; `docker compose version` works;
      `systemctl status unattended-upgrades amazon-cloudwatch-agent` shows both active; log streams appear in
      CloudWatch.
- [ ] **Cloudflare:** SSL Full (strict); the staging hostnames proxied (`staging`, `admin-staging`,
      `api-staging`, `files-staging`, `mail-staging`, set by `envs/staging-box`); Cloudflare Access in front
      of admin-staging and mail-staging. The zone's Transform Rule adds `X-Origin-Auth` (go-live-config.md,
      "Origin secret").
- [ ] **One-time setup on the box** (Session Manager: `tofu output shell`; never `send-command`, whose output
      AWS keeps):
  - **Origin certificate.** Cloudflare, SSL/TLS, Origin Server: create a certificate for the five staging
    hostnames. Put it in `/opt/nivasgo/tls/origin.pem` and the key in `/opt/nivasgo/tls/origin-key.pem`
    (`chmod 600` on the key, directory 700).
  - **Secrets.** Write the zone's origin secret to a temporary root-only file. Then run
    `sudo bash /opt/nivasgo/src/infra/staging-box/new-env.sh <domain> <that file> <tofu output backup_bucket>`
    and delete the file (clone the repo to `/opt/nivasgo/src` first).
    - It writes `/opt/nivasgo/staging.env` (mode 600) with random database, MinIO, JWT and TOTP secrets.
    - It prints the Mailpit password once: keep it in the team password manager.
- [ ] **Deploy:** `pnpm staging:deploy`, run from a workstation with `STAGING_DOMAIN=<domain>` and the AWS
      CLI logged in to the staging account. It deploys the current `main` over SSM Run Command; there is no
      SSH. On the box, `infra/staging-box/deploy-on-box.sh` does the work:
  - check out the commit and build the images (arm64 on t4g);
  - once per database, the setup (`scripts/db_login_roles.py --setup`, as the postgres superuser): the
    migration login `nivasgo_migrator` owns the database. Every deploy then migrates as `nivasgo_migrator` and
    sets the login users; the API and worker never use the superuser or the migrator;
  - start the stack and wait until it is healthy through Caddy; check that requests without the origin
    header get 403;
  - seed demo data (a no-op once present) and install the daily backup timer.
  - Then `scripts/smoke.mjs` runs read-only through Cloudflare. Deploy again after every merge to main you
    want on staging.
- [ ] **Backups:** after the first night, `aws s3 ls s3://<backup bucket>/postgres/` shows a dump.
  - The daily pg_dump runs at 02:00 IST and is kept 14 days. The box can write and read dumps but not
    delete them.
  - The daily EBS snapshot (02:30 IST, 7 kept) covers the whole disk, MinIO included.
  - Logs go to CloudWatch `/nivasgo/staging-box` (180 days).
- [ ] **Staging message inbox.** On the box, `SMS_ADAPTER` and `WHATSAPP_ADAPTER` are `mailpit`: every SMS
      and WhatsApp message (login codes included) arrives in Mailpit as an e-mail with the subject
      `SMS to +91XXXXXX1234: <first line>` (or `WhatsApp to ...`). So every demo account can log in with its
      phone number, and the code is read in Mailpit.
  - The adapter is allowed only when `APP_ENV` is `development` or `staging`. Production (and any other
    `APP_ENV`) refuses to start with it (`app/config.py`, tested in `tests/test_staging_inbox.py`).
  - **Mailpit is never public.** `mail-staging.<domain>` is reachable only through Cloudflare Access (an
    Access application allowing Srini's e-mail only), and Caddy also asks for the basic-auth password that
    `new-env.sh` printed once (stored only as a hash in `staging.env`). Without the origin header, Caddy
    answers 403 before anything else.
  - Check after the first deploy: in a private window, `https://mail-staging.<domain>` shows the Cloudflare
    Access login, not Mailpit.
- [ ] **Logins:** request a code for a demo number on staging and read it in Mailpit. Demo owners and the demo
      officer can also use **Forgot password** with their example.com e-mail; the reset e-mail arrives in
      Mailpit too.

**Staging box: restore the database** (from a Session Manager shell, as root):

```bash
cd /opt/nivasgo/src && set -a && . /opt/nivasgo/staging.env && set +a
docker run --rm --network host amazon/aws-cli:2.43.3 s3 ls "s3://$BACKUP_BUCKET/postgres/" | tail -3
docker run --rm --network host amazon/aws-cli:2.43.3 s3 cp "s3://$BACKUP_BUCKET/postgres/<file>.dump" - \
  | bash infra/staging-box/restore-postgres.sh
```

`restore-postgres.sh` recreates the database, runs the setup again and restores every object as
`nivasgo_migrator`, so the next deploy can migrate it. The CI job "Staging box stack" runs this drill on every
change to the box files.

While on the box, staging does **not** exercise ALB, RDS, ECS task roles, Secrets Manager injection, S3
Object Lock or CloudFront. Those are first tested by the production dress rehearsal below, which is why it
comes before any real user.

## Phase 1 — L−4 to L−3 weeks: create production

Prerequisites, started earlier because they take days to weeks:

- [ ] **SES:** domain verified with DKIM in ap-south-1, out of the sandbox.
- [ ] **SMS:** DLT entity and template registrations.
- [ ] **WhatsApp:** Cloud API number and templates approved.
- [ ] **Payments:** gateway account with split settlement, approved for live mode. Its **test-mode** keys
      are for the rehearsal.
- [ ] **CloudFront:** ACM certificate for `media.<domain>` in **us-east-1**, DNS-validated.
- [ ] **Cloudflare:** the zone on the Free plan with real Turnstile keys (Managed widget); Pro can be added later
      (`go-live-config.md` item 6).
- [ ] **Counsel:** the privacy notice says "erasure within 30 days" (the 29-day Object Lock + 1 day keeps to
      it).

Create it:

- [ ] Raise the budget alarm to USD 250 a month.
- [ ] `tofu apply` in `envs/production` (`production.tfvars`).
  - ARM64 tasks, db.t4g.micro Multi-AZ, `s3_lock_days = 29`.
  - Terraform refuses more than 29, because lock + 1 day of version expiry must stay within 30 days.
- [ ] Fill the four secrets (`nivasgo/production/{api,worker,web,admin}`, JSON keys) from files, as in
      `infra/terraform/README.md` "After the first apply". Use the payment gateway's **test-mode** keys for
      now.
- [ ] Build and push the linux/arm64 images (`deploy-and-smoke.md`). Then the same three calls as step 6 of
      the rebuild script below:
  - the **db-setup** task once (`tofu output db_setup_task_definition`). It is the only task that reads the
    RDS-managed master secret: it creates the migration login `nivasgo_migrator` (password from
    `MIGRATION_DATABASE_URL`, which you generate; never the master's), makes it the database owner, creates
    the extensions and sets `nivasgo.environment`;
  - the migrate task, as `nivasgo_migrator`;
  - the migrate task again with the command `python -m scripts.db_login_roles` (the api and worker login
    users).
  - Then start the services. RDS rotates the master password on its own (every 7 days); nothing of ours
    reads it after the setup, so deploys are not affected (tested in `tests/test_db_login_roles.py` and the
    "Staging box stack" CI job).
  - **To verify here:** that the RDS master may run `ALTER DATABASE ... SET nivasgo.environment` (Postgres 16
    lets only a superuser or a role with `GRANT SET ON PARAMETER` store a custom setting). If db-setup stops
    with "may not set nivasgo.environment", stop and tell Srini: the demo-photo guard then needs another home
    (a settings table), in a new PR.
- [ ] Confirm the SNS alarm email subscription.

## Phase 2 — dress rehearsal (before any real user)

Run it with synthetic people only: test phone numbers, the gateway's test cards or UPI, and a test authority
organisation. Write the results in the drill log (`backup-and-restore.md`).

- [ ] **Deploy.** Follow `deploy-and-smoke.md` end to end: arm64 images, migrate task, rolling deploy, and
      roll back once on purpose.
- [ ] **Smoke.**
  - `/v1/health` works through Cloudflare. Calling the ALB directly is refused, because of the
    security group and the origin secret.
  - Search, Schedule visit, Request to book, owner Move-in, and a pending-rent reminder (SMS, WhatsApp and
    email all arrive).
  - Photo upload: ClamAV scans it, then moderation, then it is served from `media.<domain>`.
  - A `files/` upload has a 29-day GOVERNANCE retention (`aws s3api get-object-retention`).
- [ ] **Test-mode payment.**
  - A Booking amount paid with the gateway's test instrument. The signature-verified webhook arrives,
    and replaying it changes nothing (idempotent).
  - The ledger rows and split-settlement record are right, and so is a refund (reversal entry).
  - The reconciliation job matches the gateway dashboard.
- [ ] **Authority flow.**
  - Create a test authority organisation and an officer with TOTP.
  - The officer files a request with a legal reference; a platform_admin approves it, time-boxed.
  - The officer reads the residents inside the jurisdiction only; outside it, or after expiry, gets 404.
  - Every step has an `audit_log` row, and the owner gets the `authority.access_notice`.
- [ ] **Restore drill.** Restore production's latest recovery point to a scratch instance with
      `scripts/restore_drill/restore_drill.sh`. It must pass within the RTO (`backup-and-restore.md`).
      Restore one deleted `files/` object from its version.
- [ ] **Alarms.**
  - Trigger the ALB 5xx alarm once (a bad deploy, or a test path) and see the SNS email.
  - Check that the three database alarms (freeable memory, CPU credits, connections) are in OK.
- [ ] **Logs.** Every log group is kept 180 days. Search the rehearsal's logs for the test phone numbers,
      OTP codes and tokens: there must be no hits.

## Phase 3 — production rebuild (after the rehearsal, at least 2 days before launch)

The ledger is append-only, so rehearsal payments can only leave production with the database. This script
replaces the database with a new one built from migrations alone. It deletes every snapshot, PITR backup and
AWS Backup recovery point of the rehearsal database, and puts the **live** gateway keys in place in the same
step.

Run it from a workstation with:

- the AWS CLI logged in with the production admin (break-glass) role, plus `jq`, OpenTofu and
  `CLOUDFLARE_API_TOKEN`;
- `production.tfvars` already holding the **live** `RAZORPAY_KEY_ID` (`rzp_live_…`, `api_settings`);
- a directory `$KEYS` (mode 700) with two files: `razorpay-key-secret` and `razorpay-webhook-secret`.

It stops on any error; run it again from the top only after reading what failed.

```bash
#!/bin/bash
set -euo pipefail
export AWS_REGION=ap-south-1 AWS_PAGER=""
NAME=nivasgo-production DB=nivasgo-production-db VAULT=nivasgo-production-db CLUSTER=nivasgo-production
TF=infra/terraform/envs/production
KEYS=${KEYS:?directory with the live gateway keys}
[ "$(stat -c %a "$KEYS")" = 700 ] || { echo "$KEYS must be mode 700"; exit 1; }
for f in razorpay-key-secret razorpay-webhook-secret; do [ -s "$KEYS/$f" ] || { echo "missing $KEYS/$f"; exit 1; }; done
grep -q 'RAZORPAY_KEY_ID *= *"rzp_live_' "$TF/production.tfvars" || { echo "set the live RAZORPAY_KEY_ID first"; exit 1; }
read -r -p "Delete $DB and every rehearsal backup, then rebuild from migrations? Type REBUILD: " ok
[ "$ok" = REBUILD ]
umask 077; tmp=$(mktemp -d); trap 'rm -rf "$tmp"' EXIT

echo "1. Stop everything that writes (scheduled jobs that start in this window fail harmlessly)."
for s in api worker web admin; do aws ecs update-service --cluster $CLUSTER --service $s --desired-count 0 >/dev/null; done
aws ecs wait services-stable --cluster $CLUSTER --services api worker web admin

echo "2. Delete the rehearsal database with its automated (PITR) backups, and the restore-drill instances."
for i in $(aws rds describe-db-instances --output text --query \
    "DBInstances[?DBInstanceIdentifier=='$DB' || starts_with(DBInstanceIdentifier,'nivasgo-prod-restore')].DBInstanceIdentifier"); do
  aws rds modify-db-instance --db-instance-identifier "$i" --no-deletion-protection --apply-immediately >/dev/null
  aws rds wait db-instance-available --db-instance-identifier "$i"
  aws rds delete-db-instance --db-instance-identifier "$i" --skip-final-snapshot --delete-automated-backups >/dev/null
  aws rds wait db-instance-deleted --db-instance-identifier "$i"
done
for arn in $(aws rds describe-db-instance-automated-backups --output text --query \
    'DBInstanceAutomatedBackups[].DBInstanceAutomatedBackupsArn'); do
  aws rds delete-db-instance-automated-backup --db-instance-automated-backups-arn "$arn" >/dev/null
done

echo "3. Delete manual snapshots and every AWS Backup recovery point (governance lock removed; step 4 restores it)."
for s in $(aws rds describe-db-snapshots --snapshot-type manual --output text --query 'DBSnapshots[].DBSnapshotIdentifier'); do
  aws rds delete-db-snapshot --db-snapshot-identifier "$s" >/dev/null
done
aws backup delete-backup-vault-lock-configuration --backup-vault-name $VAULT
for rp in $(aws backup list-recovery-points-by-backup-vault --backup-vault-name $VAULT --output text \
    --query 'RecoveryPoints[].RecoveryPointArn'); do
  aws backup delete-recovery-point --backup-vault-name $VAULT --recovery-point-arn "$rp"
done
until [ "$(aws backup list-recovery-points-by-backup-vault --backup-vault-name $VAULT --query 'length(RecoveryPoints)')" = 0 ]; do
  sleep 20
done

echo "4. New empty database, vault lock back, live RAZORPAY_KEY_ID in SSM. Review the plan: only those may change."
(cd "$TF" && tofu apply -var-file=production.tfvars)

echo "5. Same step: new migrator and login passwords and the LIVE gateway keys into the api and worker secrets."
echo "   (The RDS master password is never read here: only the db-setup task reads it, in step 6.)"
endpoint=$(aws rds describe-db-instances --db-instance-identifier $DB --query 'DBInstances[0].Endpoint.Address' --output text)
url() { printf 'postgresql://%s:%s@%s:5432/nivasgo?sslmode=require' "$1" "$(jq -rn --arg p "$2" '$p|@uri')" "$endpoint"; }
export OWNER_URL API_URL_NEW WORKER_URL_NEW KEY_SECRET WEBHOOK_SECRET
OWNER_URL=$(url nivasgo_migrator "$(openssl rand -hex 24)")
API_URL_NEW=$(url nivasgo_api_login "$(openssl rand -hex 24)")
WORKER_URL_NEW=$(url nivasgo_worker_login "$(openssl rand -hex 24)")
KEY_SECRET=$(tr -d '\r\n' < "$KEYS/razorpay-key-secret"); WEBHOOK_SECRET=$(tr -d '\r\n' < "$KEYS/razorpay-webhook-secret")
for c in api worker; do
  aws secretsmanager get-secret-value --secret-id nivasgo/production/$c --query SecretString --output text > "$tmp/$c.json"
done
jq '.DATABASE_URL=env.API_URL_NEW | .MIGRATION_DATABASE_URL=env.OWNER_URL
    | .RAZORPAY_KEY_SECRET=env.KEY_SECRET | .RAZORPAY_WEBHOOK_SECRET=env.WEBHOOK_SECRET' "$tmp/api.json" > "$tmp/api.new"
jq '.DATABASE_URL=env.WORKER_URL_NEW
    | .RAZORPAY_KEY_SECRET=env.KEY_SECRET | .RAZORPAY_WEBHOOK_SECRET=env.WEBHOOK_SECRET' "$tmp/worker.json" > "$tmp/worker.new"
for c in api worker; do
  aws secretsmanager put-secret-value --secret-id nivasgo/production/$c --secret-string "file://$tmp/$c.new" >/dev/null
done
unset OWNER_URL API_URL_NEW WORKER_URL_NEW KEY_SECRET WEBHOOK_SECRET

echo "6. Setup (the migrator owns the new database), migrations only (no seed), then the login users (SCRAM)."
net=$(aws ecs describe-services --cluster $CLUSTER --services worker --query 'services[0].networkConfiguration' --output json)
run_migrate() { # [overrides] [task family suffix, default migrate]
  local arn code
  arn=$(aws ecs run-task --cluster $CLUSTER --task-definition "$NAME-${2:-migrate}" --launch-type FARGATE \
    --network-configuration "$net" ${1:+--overrides "$1"} --query 'tasks[0].taskArn' --output text)
  aws ecs wait tasks-stopped --cluster $CLUSTER --tasks "$arn"
  code=$(aws ecs describe-tasks --cluster $CLUSTER --tasks "$arn" --query 'tasks[0].containers[0].exitCode' --output text)
  [ "$code" = 0 ] || { echo "${2:-migrate} task exit $code: read /nivasgo/production/${2:-migrate}"; exit 1; }
}
run_migrate "" db-setup
run_migrate
run_migrate '{"containerOverrides":[{"name":"migrate","command":["python","-m","scripts.db_login_roles"]}]}'

echo "7. Rehearsal files out of both buckets (locked files/ versions expire when their 29-day lock ends)."
aws s3 rm s3://nivasgo-private --recursive --only-show-errors
aws s3 rm s3://nivasgo-media --recursive --only-show-errors
dist=$(cd "$TF" && tofu output -json s3_buckets | jq -r .media_distribution_id)
aws cloudfront create-invalidation --distribution-id "$dist" --paths '/*' >/dev/null

echo "8. Start the services (tasks read the new secrets at start)."
for s in api worker web admin; do
  aws ecs update-service --cluster $CLUSTER --service $s --desired-count 1 --force-new-deployment >/dev/null
done
aws ecs wait services-stable --cluster $CLUSTER --services api worker web admin

echo "9. Nothing of the rehearsal is left."
[ "$(aws rds describe-db-snapshots --db-instance-identifier $DB --snapshot-type manual --query 'length(DBSnapshots)')" = 0 ]
[ "$(aws rds describe-db-instance-automated-backups --query "length(DBInstanceAutomatedBackups[?DBInstanceIdentifier=='$DB' && Status=='retained'])")" = 0 ]
[ "$(aws backup describe-backup-vault --backup-vault-name $VAULT --query 'Locked')" = true ]
echo "Rebuilt from migrations with live gateway keys. Next: the read-only smoke."
```

Then create the two platform_admin accounts (`scripts.bootstrap --admin`, go-live-config.md item 15). They
are the first real users, and the smoke below needs one of them.

## Phase 4 — read-only smoke (at least 2 days before launch)

Nothing here writes or pays: no booking, no payment, no message to anyone but the person logging in.

```bash
API_URL=https://api.<domain> WEB_URL=https://<domain> ADMIN_URL=https://admin.<domain> \
  SMOKE_ENV=production node scripts/smoke.mjs
```

- [ ] `scripts/smoke.mjs` passes. It checks:
  - **Pages:** home and login, with CSP and security headers; robots.txt; HTTP→HTTPS.
  - **Search:** public listings carry no personal data or coordinates (empty on a fresh database: that is
    expected).
  - **Refusals:** protected endpoints answer 401, and unknown paths answer 404 without a stack trace.
- [ ] **Login:** a platform_admin signs in to the admin console with their mobile code (the real SMS
      arrives) and TOTP, sees the dashboard, then signs out.
- [ ] **Search in the browser:** on the web app, Hyderabad and Vijayawada searches render (empty or with
      onboarded properties) and the map loads.
- [ ] **No payments:** the gateway dashboard shows no live transactions since the rebuild.
- [ ] Written in the drill log with the date. If it is less than 2 days before launch, move the launch.

**Go/no-go (Srini):** every box above is ticked and the drill log is written. Only then is the first real
owner onboarded.

## After launch

- **Staging:** keep the box as staging (demo data, about USD 42 a month), or move to the production-shaped
  Fargate staging (`envs/staging`, about USD 100). Decide by L+1 month.
- **Production:** at L+3 months, check the sizes against the alarms and the CloudWatch metrics. Then consider
  a 1-year Compute Savings Plan or an RDS reservation (`aws-cost-estimate.md`).
- **App dark mode** (Srini, 2026-12-31: post-launch): the app is fixed to light (`app.json` `userInterfaceStyle:
  "light"`) and stays readable when the phone is dark. Plan: a dark palette in `packages/ui-tokens` (contrast-checked)
  approved on a canvas (`docs/design/APPROVED.md`), styles keyed by colour scheme in `apps/mobile/src/theme.ts`, the
  ~49 files that use colour tokens moved over, then Maestro shots in light and dark. About 5–6 hours.
