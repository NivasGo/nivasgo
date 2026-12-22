> **Superseded by [ADR 0033](../adr/0033-aws-ec2-compose-hosting.md):** one EC2 box per environment (about USD 45 a month); the cost table is in `docs/deploy/README.md`.

# AWS cost estimate: staging box now, production at launch (ap-south-1)

Prepared 2026-12-04 for ADR 0030, updated 2026-12-05 after Srini's review. Nothing has been created in any
cloud account; this prices the Terraform (`infra/terraform/envs/*`) line by line. Sequence:
`docs/runbooks/launch-plan.md`.

**Result (USD a month; AWS bills Indian accounts through AISPL and adds 18% GST):**

| When                                                        | Before GST | With 18% GST |
| ----------------------------------------------------------- | ---------: | -----------: |
| **Now**: staging on one EC2 box (t4g.large)                 |   **≈ 42** |     **≈ 49** |
| **From L−4 weeks**: staging box + production (Fargate, RDS) |  **≈ 177** |    **≈ 209** |
| (production alone)                                          |      ≈ 136 |        ≈ 160 |

Cloudflare runs on the Free plan at launch (free Turnstile + the API's own rate limits); Pro, if added later, is
about USD 20–25 a month (not an AWS price; not re-read). With a
t3a.large box (amd64) add about USD 3.30.

## How the prices were read

Every price is the public on-demand price for **ap-south-1, in USD**, from the AWS Price List API
(`https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<offer>/current/ap-south-1/index.json`), read on
**2026-12-04/05**. The "Source" column gives the offer and its publication date. Every AWS price below was
read from the API; none is from a pricing page. A month is 730 hours.

ap-south-2 (Hyderabad) lists effectively the same prices for Fargate, RDS t4g and S3.

| Price                             | Value                                                              | Source (offer, published)                                                                                             |
| --------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------------------------------------------------- |
| Fargate Linux x86                 | $0.04256 per vCPU-h, $0.004655 per GB-h                            | AmazonECS, 2026-11-25                                                                                                 |
| Fargate Linux ARM (Graviton)      | $0.02383 per vCPU-h, $0.00261 per GB-h                             | AmazonECS, 2026-11-25 (re-checked 2026-12-05: the only on-demand ARM SKUs; 44% below x86 in Mumbai, 20% in us-east-1) |
| RDS PostgreSQL db.t4g.micro       | $0.021/h single-AZ, $0.042/h Multi-AZ                              | AmazonRDS, 2026-12-02                                                                                                 |
| RDS PostgreSQL db.t4g.small       | $0.042/h single-AZ, $0.084/h Multi-AZ                              | AmazonRDS, 2026-12-02                                                                                                 |
| RDS PostgreSQL db.t4g.medium      | $0.084/h single-AZ, $0.167/h Multi-AZ                              | AmazonRDS, 2026-12-02                                                                                                 |
| RDS gp3 storage                   | $0.131/GB-mo single-AZ, $0.262/GB-mo Multi-AZ                      | AmazonRDS, 2026-12-02                                                                                                 |
| RDS / AWS Backup snapshot storage | $0.095/GB-mo; automated backups free up to the provisioned storage | AmazonRDS, 2026-12-02; RDS pricing page                                                                               |
| S3 Standard                       | $0.025/GB-mo; PUT $0.005 per 1,000; GET $0.0004 per 1,000          | AmazonS3, 2026-11-29                                                                                                  |
| CloudWatch Logs                   | ingest $0.67/GB, storage $0.03/GB-mo, 5 GB a month free            | AmazonCloudWatch, 2026-11-25                                                                                          |
| CloudWatch alarm (standard)       | $0.10 per alarm metric-month; first 10 free per account            | AmazonCloudWatch, 2026-11-25                                                                                          |
| Application Load Balancer         | $0.0239/h + $0.008 per LCU-h                                       | AWSELB, 2026-11-25                                                                                                    |
| Public IPv4 address               | $0.005/h ($3.65 a month)                                           | AmazonVPC, 2026-12-04                                                                                                 |
| Interface VPC endpoint            | $0.013 per AZ-h + $0.01/GB; S3 gateway endpoint free               | AmazonVPC, 2026-12-04                                                                                                 |
| NAT gateway                       | $0.056/h + $0.056/GB                                               | AmazonEC2, 2026-12-03                                                                                                 |
| Secrets Manager                   | $0.40 per secret-month; $0.05 per 10,000 calls                     | AWSSecretsManager, 2026-11-25                                                                                         |
| KMS customer key                  | $1 per key-month; 20,000 requests free                             | awskms, 2026-11-25                                                                                                    |
| SES outbound email                | $0.10 per 1,000                                                    | AmazonSES, 2026-11-04                                                                                                 |
| ECR storage                       | $0.10/GB-mo                                                        | AmazonECR, 2026-12-03                                                                                                 |
| Data transfer out to internet     | first 100 GB a month free, then $0.1093/GB                         | AWSDataTransfer, 2026-11-19                                                                                           |
| CloudFront, India edge            | $0.109/GB; $0.012 per 10,000 HTTPS requests                        | AmazonCloudFront, 2026-10-19                                                                                          |
| Route 53 hosted zone              | $0.50 per zone-month (first 25); queries $0.40 per million         | AmazonRoute53, 2026-12-04                                                                                             |
| EC2 t4g.small / medium / large    | $0.0112 / $0.0224 / $0.0448 per hour                               | AmazonEC2, 2026-12-03                                                                                                 |
| EC2 t3a.large                     | $0.0493 per hour                                                   | AmazonEC2, 2026-12-03                                                                                                 |
| EBS gp3 / EBS snapshot            | $0.0912/GB-mo / $0.05/GB-mo                                        | AmazonEC2, 2026-12-03                                                                                                 |

## Launch-scale assumptions

- **Traffic.** A few hundred properties and a few thousand searches a day, which is under 1 ALB LCU
  (production) and about 0.3 LCU (staging).
- **Data.** Database under 2 GB, on the 20 GB volume Terraform allocates. 20 GB of files in production and
  2 GB in staging.
- **Delivery and email.** 50 GB of photo delivery a month in production, about 1 million requests.
  20,000 emails a month in production.
- **Logs.** 10 GB a month in production, 3 GB in staging (codes, not bodies).
- **Accounts.** Staging and production are separate AWS accounts, so each gets the 5 GB logs, 10 alarms and
  100 GB transfer free tiers. If they share one account, add about USD 2.
- **Staging box data.** About 15 GB used on the 40 GB volume; daily snapshots are incremental (about 1 GB a
  day changes), so 7 of them hold about 22 GB.
- **Free tiers.** No Savings Plans or reserved instances. No "first 12 months" free tier is counted.
- **Not counted.** CloudFront's always-free 1 TB is not counted because it was not confirmed for this
  offer. If it applies, CloudFront is about $0.

## Now: staging on one EC2 box (`envs/staging-box`)

| Line                          | Sizing                                                                        | USD / month |
| ----------------------------- | ----------------------------------------------------------------------------- | ----------: |
| EC2 t4g.large                 | 2 vCPU, 8 GiB, arm64 (t3a.large: $35.99)                                      |       32.70 |
| EBS gp3                       | 40 GB                                                                         |        3.65 |
| Elastic IP (public IPv4)      | 1 address                                                                     |        3.65 |
| EBS snapshots (DLM, daily, 7) | about 22 GB-month                                                             |        1.10 |
| CloudWatch Logs (180 days)    | 3 GB ingest (free tier), about 18 GB kept at most                             |        0.40 |
| Auto-recover alarm            | 1 (within the 10 free)                                                        |        0.00 |
| Secrets, KMS, data transfer   | secrets in a root-only file on the box; AWS-managed EBS key; under 100 GB out |        0.00 |
| **Staging box total**         |                                                                               |    **≈ 42** |

Postgres, MinIO, ClamAV, Mailpit and the apps run as containers on the box, so there is no RDS, S3,
CloudFront or Secrets Manager line. The trade-off: staging does not exercise those services, which the
production dress rehearsal covers (`launch-plan.md`).

## Production (Multi-AZ database, API autoscaling 1–3, ARM64)

| Line                                               | Sizing                                                                                                           | USD / month |
| -------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------- | ----------: |
| Fargate `api` (ARM64)                              | 0.25 vCPU, 1 GB, 1 task (up to 3 when busy)                                                                      |        6.25 |
| Fargate `worker` + ClamAV sidecar (ARM64)          | 0.5 vCPU, 4 GB (ClamAV reserves 2.5 GB)                                                                          |       16.32 |
| Fargate `web` (ARM64)                              | 0.25 vCPU, 0.5 GB                                                                                                |        5.30 |
| Fargate `admin` (ARM64)                            | 0.25 vCPU, 0.5 GB                                                                                                |        5.30 |
| Fargate scheduled jobs + migrations                | two daily jobs of a few minutes                                                                                  |        0.06 |
| RDS PostgreSQL 16 + PostGIS                        | db.t4g.micro, Multi-AZ                                                                                           |       30.66 |
| RDS storage                                        | 20 GB gp3, Multi-AZ                                                                                              |        5.24 |
| RDS point-in-time backups (14 days)                | within the free allowance                                                                                        |        0.00 |
| AWS Backup daily snapshots (35 days, locked vault) | about 30 GB-month                                                                                                |        2.85 |
| KMS key (backup vault)                             | 1 key                                                                                                            |        1.00 |
| Application Load Balancer                          | 1 ALB, about 1 LCU                                                                                               |       23.29 |
| Public IPv4                                        | 4 tasks + ALB in 2 AZs = 6 addresses                                                                             |       21.90 |
| CloudWatch Logs (180 days) + alarms                | 10 GB ingest, 5 GB of it free; about 15 alarm metrics, 10 free (incl. freeable memory, CPU credits, connections) |        4.75 |
| S3 private + media                                 | 20 GB, about 100k PUT, 1M GET                                                                                    |        1.50 |
| CloudFront (media)                                 | 50 GB, 1M HTTPS requests                                                                                         |        6.65 |
| Data transfer out (ALB to Cloudflare)              | under 100 GB                                                                                                     |        0.00 |
| Secrets Manager                                    | 4 secrets (api, worker, web, admin; JSON keys)                                                                   |        1.60 |
| SES                                                | 20,000 emails                                                                                                    |        2.00 |
| ECR                                                | about 5 GB of images (untagged expire in 7 days)                                                                 |        0.50 |
| Cloud Map private DNS (web/admin to api)           | 1 zone                                                                                                           |        0.50 |
| **Production total**                               |                                                                                                                  |   **≈ 136** |

## For reference: production-shaped Fargate staging (`envs/staging`, not used before launch)

| Line                                           | Sizing                          | USD / month |
| ---------------------------------------------- | ------------------------------- | ----------: |
| Fargate api, worker + ClamAV, web, admin, jobs | same sizes as production, ARM64 |       33.23 |
| RDS PostgreSQL 16 + PostGIS                    | db.t4g.micro, single-AZ         |       15.33 |
| RDS storage                                    | 20 GB gp3                       |        2.62 |
| AWS Backup snapshots                           | about 20 GB-month               |        1.90 |
| KMS key                                        | 1                               |        1.00 |
| Application Load Balancer                      | about 0.3 LCU                   |       19.20 |
| Public IPv4                                    | 6 addresses                     |       21.90 |
| CloudWatch Logs (180 days) + 9 alarms          | 3 GB ingest (free tier)         |        1.40 |
| S3, CloudFront, SES, ECR, Cloud Map            | small                           |        1.90 |
| Secrets Manager                                | 4 secrets                       |        1.60 |
| **Fargate staging total**                      |                                 |   **≈ 100** |

## What the lean profile already avoids

| Option not taken                                                                 | Would cost (per environment)                                   |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| NAT gateway instead of task public IPs                                           | about $41 per AZ + $0.056/GB, instead of $14.60 for 4 task IPs |
| Interface endpoints (ECR api, ECR dkr, Logs, Secrets Manager, SSM, SES) in 2 AZs | 6 × 2 × $0.013 × 730 = **$113.88** + $0.01/GB                  |
| ClamAV as its own Fargate service (0.5 vCPU, 3 GB) + its IPv4                    | about $29, instead of about $10 of extra worker memory         |
| db.t4g.small Multi-AZ instead of micro (production)                              | $61.32 instead of $30.66                                       |

## Adopted after review (2026-12-05)

- **Staging on one EC2 box** until L−4 weeks: about USD 92 a month less than Fargate staging
  (USD 42 instead of USD 100 after the changes below).
- **Fargate ARM64** everywhere: USD 26.11 less per environment. CI builds the three images natively for
  linux/arm64 (job "Docker images arm64"); ClamAV moved to `clamav/clamav-debian`, which has an arm64 build.
- **One secret per consumer** (api, worker, web, admin) holding JSON keys: USD 7.60 less per environment.

## Cheaper options not taken

| Option                                                               |           Saves | Trade-off                                                                                                                                                     |
| -------------------------------------------------------------------- | --------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Stop the staging box outside working hours** (about 12 h × 5 days) |       about $20 | Staging is unavailable at night and on weekends; the volume and IP still bill. Snapshots and OS updates are timed for 02:30–03:30 IST and would need to move. |
| **Single-AZ production database at launch**                          |       about $18 | An AZ outage means hours down while restoring from PITR. Not recommended once residents depend on it.                                                         |
| **1-year Compute Savings Plan / RDS reserved instance**              | not priced here | A commitment for 1 year; worth it after the sizes settle (about 3 months after launch).                                                                       |

## Things that will move the numbers

- **db.t4g.micro has 1 GiB of memory.** Watch `FreeableMemory` and the pool alarms. Moving production to
  db.t4g.small adds about $31 a month.
- **API autoscaling.** Each extra API task adds about $6.25 for compute (ARM64) plus $3.65 for its IPv4
  address, while it runs.
- **Photo traffic** is the main variable cost: $0.109 per GB from CloudFront.
- **The INR bill** depends on the exchange rate on the invoice date. GST is 18%; it is recoverable as
  input tax credit if NivasGo is GST-registered.
