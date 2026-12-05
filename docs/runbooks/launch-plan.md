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
- [ ] **Deploy the stack on the box.**
  - Use `APP_ENV=staging`, login roles (not the postgres superuser, `database-roles.md`),
    `ORIGIN_SHARED_SECRET` and TLS on 443 with a Cloudflare Origin CA certificate.
  - Put the secrets in `/opt/nivasgo/staging.env` (mode 600, root only). They never go in git or in user data.
  - The compose overlay for this (`infra/docker-compose.staging-box.yml`) comes in a **follow-up PR**.
    Until it is merged the box is ready, but no stack runs on it.
- [ ] Cloudflare: SSL Full (strict), the staging hostnames proxied, and Cloudflare Access in front of
      admin-staging and the Mailpit UI.
- [ ] Seed demo data (`seed:reset`). Demo photos carry `is_demo = true`; that is allowed on staging only.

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
- [ ] **Cloudflare:** the zone on Pro, with Turnstile keys.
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
- [ ] Create the database login roles (`database-roles.md`) and set `ALTER DATABASE ... SET nivasgo.environment`.
- [ ] Build and push the linux/arm64 images (`deploy-and-smoke.md`). Run the migrate task, then start the
      services.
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
- [ ] **Reset before go-live.**
  - **Database:** drop and recreate the `nivasgo` database, then run the migrations and recreate the login
    roles (`database-roles.md`). The ledger is append-only, so this is the only way rehearsal payments leave
    production. AWS Backup recovery points from the rehearsal expire after 35 days; they hold synthetic data
    only.
  - **Files:** delete the rehearsal objects in both buckets. Locked `files/` versions disappear when their
    29-day lock ends.
  - **Payments:** swap the gateway keys from test mode to live mode in the api and worker secrets, then
    redeploy.

**Go/no-go (Srini):** every box above is ticked and the drill log is written. Only then is the first real
owner onboarded.

## After launch

- **Staging:** keep the box as staging (demo data, about USD 42 a month), or move to the production-shaped
  Fargate staging (`envs/staging`, about USD 100). Decide by L+1 month.
- **Production:** at L+3 months, check the sizes against the alarms and the CloudWatch metrics. Then consider
  a 1-year Compute Savings Plan or an RDS reservation (`aws-cost-estimate.md`).
