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
- **Malware scanning**: GuardDuty Malware Protection for S3 on both boxes, no ClamAV container (section
  below; replaced the clamd container on PROD and the simulated scanner on QA, 2026-12-08).
- **Object Lock** stays on the docs bucket (per-object GOVERNANCE retention for `files/`, 29 days in PROD,
  7 in QA, ADR 0030), so the 30-day erasure promise and the lock tests keep holding.
- **Log retention**: CloudWatch Logs 14 days on QA and **180 days on PROD** (not 30): CERT-In's April 2022
  directions require 180 days of logs kept in India. At our volume the difference is a few cents a month.
- **The staging box and the Fargate/RDS Terraform are removed**; git history keeps them. The Railway compose
  stays for CI only.

## Malware scanning: GuardDuty Malware Protection for S3

Added 2026-12-08 (needs Srini's OK: paid service). Amends [ADR 0026](0026-malware-scanning-security-events-and-owner-mfa.md).

**Why.**

- **Memory.** clamd needs about 1.25 GB resident (1.5 GB while it reloads signatures). On the 4 GB PROD box that
  left the stack over its RAM and leaning on swap; on the 2 GB QA box it could not run at all, so QA used the
  simulated scanner and never exercised the real path. Without clamd every service fits in 80 % of RAM without
  swap (`deploy/README.md`, "Memory").
- **One code path.** QA and PROD (and, with a local stand-in, development and CI) decide "usable" the same way:
  the worker reads the tag `GuardDutyMalwareScanStatus` that GuardDuty writes on the scanned object. No signature
  updates to watch, no sidecar to keep healthy.

**How.**

- Terraform (`infra/terraform/modules/storage/malware_protection.tf`): one `aws_guardduty_malware_protection_plan`
  per environment on `nivasgo-<env>-docs`, tagging on, prefixes `raw/` (browser uploads; PDFs are served from
  there), `photos/` and `files/` (what the app re-encodes and serves). Its own service role
  `nivasgo-<env>-malware-scan`, from the AWS template narrowed to those prefixes; no KMS (SSE-S3).
- **No GuardDuty detector.** Malware Protection for S3 runs as an independent feature; a detector would turn on
  GuardDuty's paid account-wide threat detection. Without one there are no GuardDuty findings; the app raises its
  own alert (`malware_found` security event, admin email) from the tag.
- The instance role may read object tags on the docs bucket and is explicitly denied writing or deleting them,
  so neither the app nor a forged upload header can mark a file clean.
- App (`MALWARE_SCANNER=guardduty`): `NO_THREATS_FOUND` → clean; `THREATS_FOUND` → quarantine, exactly the
  existing infected path; `UNSUPPORTED` / `ACCESS_DENIED` / `FAILED` → scan "failed" (never usable, security
  event, reason code kept); no tag within `SCAN_RESULT_TIMEOUT_MINUTES` (60) → scan "failed" (`timeout`). A
  failed photo is rejected with the reason; a failed document answers `file_scan_failed`. Production accepts
  `guardduty` or `clamav`; `simulated` (local/CI: writes the same tag on MinIO, EICAR → `THREATS_FOUND`, then reads
  it the same way) stays refused.
- **No bucket policy denying reads of untagged objects.** The API reads a raw image at upload completion (EXIF
  strip, re-encode) before any scan can finish, and quarantine copies a `THREATS_FOUND` object; the GuardDuty role
  itself must read untagged objects. The database gate (`scan_status`, set only from the tag) stays the control,
  as it was with ClamAV.
- **Availability.** GuardDuty has an ap-south-2 endpoint and AWS says Malware Protection for S3 runs in every
  region GuardDuty does. Confirm at setup that the GuardDuty console in ap-south-2 offers "Malware Protection for
  S3" (`docs/deploy/README.md` step 6) before applying.

**Cost.** Per object evaluated and per GB scanned; the free tier is 1,000 objects + 1 GB a month per account and
region, which QA and PROD share (one account, one region). At us-east-1 rates ($0.215 per 1,000 objects, $0.09
per GB; ap-south-2 rates were not readable) our expected volume of about 825 objects and 0.75 GB a month costs
**$0**; ten times that is about **$2 a month**. Every photo is scanned as four objects (raw upload + three
widths). Details and assumptions: `docs/deploy/README.md`.

## Consequences

- One box per environment is a single point of failure. Recovery: a daily EBS snapshot (PROD), nightly
  pg_dump plus WAL-G point-in-time recovery to S3, and a box that rebuilds from Terraform + `deploy.sh`.
- Postgres shares memory with the apps. Moving to RDS later is a runbook step (`docs/deploy/README.md`).
- Vertical scaling is one instance-type change plus a reboot.
