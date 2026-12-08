# 0033 — Hosting on AWS: one EC2 box per environment, Docker Compose, ap-south-2 (Hyderabad)

- Status: Accepted (Srini, 2026-12-08: "Make the repo ready for QA and PROD on AWS", fixed decisions)
- Date: 2026-12-08
- Supersedes: the hosting parts of [0030](0030-data-residency.md) (Mumbai, ECS Fargate, RDS, ALB, Cloudflare
  edge, Secrets Manager, the staging box) and the Secrets Manager part of
  [0025](0025-database-roles-and-secrets.md). Data residency itself (everything in India) still holds.

## Context

The Fargate + RDS + ALB plan in 0030 costs about USD 177 a month before launch. Srini chose a smaller shape
that can grow later: one Graviton EC2 box per environment running the same Compose stack we already run
locally, for about USD 45 a month for QA and PROD together (`docs/deploy/README.md`).

## Decision (Srini's fixed decisions)

1. **Region ap-south-2 (Hyderabad)** for every data-holding resource; region is configurable per service.
   - **SES is offered in ap-south-2** (API endpoint `email.ap-south-2.amazonaws.com`, launched June 2025).
     AWS lists no SES **SMTP** endpoint there, so production email uses the SES API adapter
     (`EMAIL_ADAPTER=ses`), never SMTP. `SES_REGION` defaults to `ap-south-2`; set `ap-south-1` to fall back.
   - CloudFront certificates live in us-east-1 (CloudFront requires it; they hold no data).
2. **Two environments, one EC2 each**: QA `t4g.small` (20 GB), PROD `t4g.medium` (40 GB), Ubuntu 24.04
   arm64, encrypted gp3, Elastic IP, ports 80/443 only, no SSH (SSM Session Manager).
3. **Domains**: PROD `nivasgo.com` (`www` → 301 to apex), QA `qa.nivasgo.com`. The API is served on the same
   origin under `/api`. DNS in **Route 53**; Caddy gets certificates automatically.
4. **Compose per box**: caddy, web, admin, api, worker (api image), postgres (16 + PostGIS), backup
   (pg_dump + WAL-G), plus the one-shot migrate and DB-roles steps.
5. **Files in S3**: `nivasgo-<env>-media` (approved photos, public only through CloudFront + OAC),
   `nivasgo-<env>-docs` (private, presigned GET, never via CDN, versioned), `nivasgo-<env>-backups`
   (private, versioned, colder storage after 30 days). MinIO stands in locally.
6. **Secrets in SSM Parameter Store** (SecureString, `/nivasgo/<env>/*`), never Secrets Manager. No AWS keys
   on servers or in GitHub: instance roles and GitHub OIDC.
7. **CI/CD in GitHub Actions**: arm64 images to ECR tagged with the commit SHA; main → QA; tag `v*` → PROD
   (same image, reviewer approval); one-click rollback.

## Decisions taken while adapting (not in Srini's list; easy to change)

- **Admin console** runs on the same box at `admin.<domain>` (`admin.qa.nivasgo.com`), because CLAUDE.md
  keeps it on its own domain. Its API calls go server-side to the API, as they do now.
- **QA runs `APP_ENV=staging`**: the existing staging rules (TOTP off, ADR 0028; simulated payments allowed)
  are the QA rules. Infrastructure names say `qa`.
- **No Cloudflare in front**, so the origin-secret check (`ORIGIN_SHARED_SECRET`) is off on these boxes
  (`ORIGIN_CHECK=off`). Turnstile, the app's own rate limits and Caddy stay. A WAF can be added later
  (AWS WAF needs CloudFront or an ALB in front of the box).
- **Malware scanning**: production refuses to start without ClamAV (ADR 0026). PROD runs clamd
  (`clamav/clamav-debian`, `ConcurrentDatabaseReload no`, 1.25 GB limit) with a 2 GB swap file on the box.
  QA (2 GB RAM, test data only) uses the simulated scanner.
- **Object Lock** stays on the docs bucket (per-object GOVERNANCE retention for `files/`, 29 days in PROD,
  7 in QA, ADR 0030), so the 30-day erasure promise and the lock tests keep holding.
- **Log retention**: CloudWatch Logs 14 days on QA and **180 days on PROD** (not 30): CERT-In's April 2022
  directions require 180 days of logs kept in India. At our volume the difference is a few cents a month.
- **The staging box and the Fargate/RDS Terraform are removed**; git history keeps them. The Railway compose
  stays for CI only.

## Consequences

- One box per environment is a single point of failure. Recovery: a daily EBS snapshot (PROD), nightly
  pg_dump plus WAL-G point-in-time recovery to S3, and a box that rebuilds from Terraform + `deploy.sh`.
- Postgres shares memory with the apps. Moving to RDS later is a runbook step (`docs/deploy/README.md`).
- Vertical scaling is one instance-type change plus a reboot.
