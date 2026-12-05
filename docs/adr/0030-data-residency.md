# 0030 — Data residency: all personal data in AWS ap-south-1 (Mumbai); Cloudflare only at the edge

- Status: Proposed (needs Srini's review)
- Date: 2026-12-04
- Supersedes: the Railway deployment plan (`docs/runbooks/railway-deploy.md`) and the Cloudflare R2 part of
  [0012](0012-local-object-storage.md) and [0014](0014-uploads-and-files.md)
- Amends: [0026](0026-malware-scanning-security-events-and-owner-mfa.md) (ClamAV runs inside the worker task)

## Context

NivasGo holds resident registers, masked ID documents, CCTV-check photos, payments metadata and the audit
log, and it gives police and officials jurisdiction-scoped access to some of that (ADR 0023). The plan was a
Railway stack (Postgres in Singapore) with files in Cloudflare R2, which places data outside India.

Why the data has to be in India:

- **Resident registers and authority access.** Police and government officials will ask where register data
  lives. "In India, in an AWS region, under Indian law" is the answer they and owners trust.
- **CERT-In (Directions of 28 April 2022).** ICT system logs must be kept for 180 days **within Indian
  jurisdiction**, and incidents reported within 6 hours.
- **DPDP Act 2023.** Transfers abroad are allowed unless notified otherwise, but a breach or a government
  request is simpler to handle when nothing is abroad. Keeping everything in India also avoids depending on
  future negative lists.
- **Latency.** Mumbai is about 10–20 ms from Hyderabad and Vijayawada; Singapore is about 60–80 ms.

## Decision

1. **Region:** every resource that stores data is in **AWS ap-south-1 (Mumbai)**. That covers RDS
   PostgreSQL 16 + PostGIS, both S3 buckets, the AWS Backup vault and its snapshots, Secrets Manager, SSM,
   CloudWatch Logs, ECR, SES (email is sent from ap-south-1) and the ECS tasks.
   - **ap-south-2 (Hyderabad)** is the documented alternative and the region for a future cross-region
     backup copy that stays in India.
   - To switch: set `aws_region = "ap-south-2"` in both envs. Before choosing it, check that Fargate,
     RDS PostgreSQL 16 with the PostGIS extension, AWS Backup and SES are offered there. SES in particular
     may not be, in which case email stays in ap-south-1.
   - Prices are effectively the same as Mumbai's (`docs/ops/aws-cost-estimate.md`).
2. **Cloudflare is the edge only** and stores nothing of ours.
   - It provides DNS, WAF and rate limits, Turnstile, and caching of public pages and assets.
   - It has no R2, no Workers KV/D1 and no Logpush to a non-Indian destination.
   - Requests do pass through Cloudflare's network, where TLS is terminated at the nearest edge (Indian
     edges for Indian users, but not guaranteed). Pinning TLS termination to India needs Cloudflare's
     Enterprise Data Localization Suite; we do not propose it. Cloudflare stores no request bodies for us.
3. **Files: AWS S3 in ap-south-1** (same S3 API; config, Terraform, docs and a small storage change).
   - **Private bucket.** Versioning and **Object Lock** are on, with no bucket-wide default retention. The
     API puts each object under `files/` in **GOVERNANCE** retention for `S3_LOCK_DAYS` (production 30,
     staging 7). `files/` holds processed documents, CCTV-check photos and quarantine sources.
     - `raw/` (originals that still carry EXIF/location, and ID PDFs) and `photos/` are **not** locked, so
       deleting them works at once. A bucket-wide default lock would have kept EXIF originals and wrongly
       uploaded IDs for the whole lock period. That is why the lock is set per object in
       `app/storage.py: put_bytes`, a small code change beyond "config only".
     - Noncurrent versions expire after 1 day; a locked one only once its lock ends.
     - The task role may not delete versions, bypass governance retention or change bucket, lifecycle or
       lock settings. Only a break-glass administrator identity can (`docs/runbooks/backup-and-restore.md`).
     - Production refuses to start with `S3_LOCK_DAYS < 1` or without `files/` in `S3_LOCK_PREFIXES`.
   - **Media bucket.** It is also private, and approved photos are served only through a **CloudFront**
     distribution (Origin Access Control) on `media.<domain>`. Cloudflare holds a DNS-only CNAME to it, so
     Cloudflare never caches media.
     - CloudFront caches public photos at its edges, PriceClass_200, which includes India. These are
       approved listing photos with EXIF stripped, published on purpose, so they are not personal data.
     - The CloudFront certificate has to be in us-east-1. It holds no data.
   - **Credentials.** There are no S3 keys on AWS: the ECS task role is used. `S3_ACCESS_KEY_ID` is empty,
     so boto3 uses its default credential chain.
   - **Removed:** the R2 7-day bucket lock on `files/`, the "R2 has no versioning" workaround, the R2 API
     token secrets, and the scanner's comment about R2-locked quarantine sources.
4. **Logs:** CloudWatch Logs in ap-south-1, kept **180 days**. Terraform validation refuses less in the app
   and database modules. Logs carry codes and hashed IPs, never personal data (ADR 0025).
5. **Lean profile by default (Terraform, never applied by Claude):**
   - **Tasks.** Fargate tasks at their smallest working sizes, one task each. Production's API autoscales
     to 3.
   - **Database.** RDS on db.t4g.micro (Graviton), with PITR on. Production is Multi-AZ, staging
     single-AZ.
   - **No NAT gateway.** Tasks run in public subnets with a public IP. Their security groups take traffic
     only from the ALB and each other, and allow outbound 443 plus 5432 to the database. RDS is in private
     subnets with no route out. S3 goes through the free gateway endpoint. Secrets Manager, SES, ECR and
     CloudWatch Logs are reached over HTTPS on the public AWS endpoints in the same region.
   - **ClamAV** is a sidecar container in the worker task (`CLAMAV_HOST=localhost`), not a separate
     service.
6. **Railway:** `docs/runbooks/railway-deploy.md` and `.railway/railway.ts` are superseded and will not be
   used for production. `infra/docker-compose.railway.yml` and the CI job "Railway-shaped stack" stay, for
   local and CI testing only.

## Processors outside this boundary (by design, no stored personal data of ours)

- **Messaging.** Meta's WhatsApp Cloud API, DLT SMS operators and Expo, APNs and FCM pushes carry message
  text to the recipient. Templates carry the minimum, and lock-screen pushes are generic (ADR 0015, 0024).
- **Payments.** The payment gateway is regulated by the RBI, whose storage-localisation rule applies to it.
- **Maps.** The maps vendor gets no personal data; device location never leaves the browser (ADR 0016).
- **Code and CI.** GitHub and CI hold code and synthetic test data only.

## Consequences

- **Erasure is delayed for locked files.** A deleted `files/` object disappears for the app at once, but
  its locked version stays until its retain-until date, then expires within a day. That is up to
  `S3_LOCK_DAYS + 1` days, 31 in production. **To confirm with counsel** against "erasure within 30 days".
  Setting production to 29 days keeps it inside 30 if counsel requires that.
- **CloudFront edge caches.** A photo removed after approval can stay cached until its TTL. Invalidate with
  the `media_distribution_id` output when it matters. The same was true of Cloudflare's cache before.
- **Public task IPs.** Each task has a public IPv4 address (about USD 3.65 a month each). That is cheaper
  than a NAT gateway or interface endpoints at this scale (`docs/ops/aws-cost-estimate.md`). Because
  ingress is limited to security groups, nothing reaches a task directly. Add NAT, `nat_gateway_count`
  1 or 2, when a compliance review asks for private tasks.
- **Cost.** About USD 135 a month for staging and USD 170 for production at launch, before 18% GST
  (`docs/ops/aws-cost-estimate.md`, with cheaper options and their trade-offs).
- **Local stays the same.** MinIO for dev and CI, with the lock tested against a MinIO bucket created with
  Object Lock (`apps/api/tests/test_storage_lock.py`).
