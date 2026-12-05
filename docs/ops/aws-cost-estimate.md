# AWS cost estimate: staging and production in ap-south-1 (launch scale)

Prepared 2026-12-04 for ADR 0030. Nothing has been created in any cloud account; this is the Terraform lean
profile (`infra/terraform/envs/*`) priced line by line.

**Result:** about **USD 134 a month for staging** and **USD 170 a month for production**, about USD 304
together. AWS bills Indian accounts through AISPL and adds **18% GST**, which brings it to about
**USD 359**. Cloudflare Pro for production is extra, at about USD 20–25 a month (not re-read today).

## How the prices were read

Every price is the public on-demand price for **ap-south-1, in USD**, from the AWS Price List API
(`https://pricing.us-east-1.amazonaws.com/offers/v1.0/aws/<offer>/current/ap-south-1/index.json`), read on
**2026-12-04**. The "Source" column gives the offer and its publication date. The few prices that were not
re-read today are marked **(not re-read)**; check them before budgeting. A month is 730 hours.

ap-south-2 (Hyderabad) lists effectively the same prices for Fargate, RDS t4g and S3.

| Price                             | Value                                                              | Source (offer, published)                                                   |
| --------------------------------- | ------------------------------------------------------------------ | --------------------------------------------------------------------------- |
| Fargate Linux x86                 | $0.04256 per vCPU-h, $0.004655 per GB-h                            | AmazonECS, 2026-11-25                                                       |
| Fargate Linux ARM (Graviton)      | $0.02383 per vCPU-h, $0.00261 per GB-h                             | AmazonECS, 2026-11-25 — **verify** (44% below x86; AWS usually quotes ~20%) |
| RDS PostgreSQL db.t4g.micro       | $0.021/h single-AZ, $0.042/h Multi-AZ                              | AmazonRDS, 2026-12-02                                                       |
| RDS PostgreSQL db.t4g.small       | $0.042/h single-AZ, $0.084/h Multi-AZ                              | AmazonRDS, 2026-12-02                                                       |
| RDS PostgreSQL db.t4g.medium      | $0.084/h single-AZ, $0.167/h Multi-AZ                              | AmazonRDS, 2026-12-02                                                       |
| RDS gp3 storage                   | $0.131/GB-mo single-AZ, $0.262/GB-mo Multi-AZ                      | AmazonRDS, 2026-12-02                                                       |
| RDS / AWS Backup snapshot storage | $0.095/GB-mo; automated backups free up to the provisioned storage | AmazonRDS, 2026-12-02; RDS pricing page                                     |
| S3 Standard                       | $0.025/GB-mo; PUT $0.005 per 1,000; GET $0.0004 per 1,000          | AmazonS3, 2026-11-29                                                        |
| CloudWatch Logs                   | ingest $0.67/GB, storage $0.03/GB-mo, 5 GB a month free            | AmazonCloudWatch, 2026-11-25                                                |
| CloudWatch alarm (standard)       | $0.10 per alarm-month                                              | CloudWatch pricing page (not re-read)                                       |
| Application Load Balancer         | $0.0239/h + $0.008 per LCU-h                                       | AWSELB, 2026-11-25                                                          |
| Public IPv4 address               | $0.005/h ($3.65 a month)                                           | AmazonVPC, 2026-12-04                                                       |
| Interface VPC endpoint            | $0.013 per AZ-h + $0.01/GB; S3 gateway endpoint free               | AmazonVPC, 2026-12-04                                                       |
| NAT gateway                       | about $0.056/h + $0.056/GB                                         | VPC pricing page (not re-read)                                              |
| Secrets Manager                   | $0.40 per secret-month; $0.05 per 10,000 calls                     | AWSSecretsManager, 2026-11-25                                               |
| KMS customer key                  | $1 per key-month; 20,000 requests free                             | awskms, 2026-11-25                                                          |
| SES outbound email                | $0.10 per 1,000                                                    | AmazonSES, 2026-11-04                                                       |
| ECR storage                       | $0.10/GB-mo                                                        | AmazonECR, 2026-12-03                                                       |
| Data transfer out to internet     | first 100 GB a month free, then $0.1093/GB                         | AWSDataTransfer, 2026-11-19                                                 |
| CloudFront, India edge            | $0.109/GB; $0.012 per 10,000 HTTPS requests                        | AmazonCloudFront, 2026-10-19                                                |
| Route 53 private hosted zone      | $0.50 per zone-month (Cloud Map namespace)                         | Route 53 pricing page (not re-read)                                         |
| EC2 t4g.small / medium / large    | $0.0112 / $0.0224 / $0.0448 per hour                               | AmazonEC2, 2026-12-03                                                       |
| EBS gp3                           | $0.0912/GB-mo                                                      | AmazonEC2, 2026-12-03                                                       |

## Launch-scale assumptions

- **Traffic.** A few hundred properties and a few thousand searches a day, which is under 1 ALB LCU
  (production) and about 0.3 LCU (staging).
- **Data.** Database under 2 GB, on the 20 GB volume Terraform allocates. 20 GB of files in production and
  2 GB in staging.
- **Delivery and email.** 50 GB of photo delivery a month in production, about 1 million requests.
  20,000 emails a month in production.
- **Logs.** 10 GB a month in production, 3 GB in staging (codes, not bodies).
- **Accounts.** Staging and production are separate AWS accounts, so each gets the 5 GB logs and 100 GB
  transfer free tiers. If they share one account, add about USD 2.
- **Free tiers.** No Savings Plans or reserved instances. No "first 12 months" free tier is counted.
- **Not counted.** CloudFront's always-free 1 TB is not counted because it was not confirmed for this
  offer. If it applies, CloudFront is about $0.

## Production (Multi-AZ database, API autoscaling 1–3)

| Line                                               | Sizing                                           | USD / month |
| -------------------------------------------------- | ------------------------------------------------ | ----------: |
| Fargate `api`                                      | 0.25 vCPU, 1 GB, 1 task (up to 3 when busy)      |       11.17 |
| Fargate `worker` + ClamAV sidecar                  | 0.5 vCPU, 4 GB (ClamAV reserves 2.5 GB)          |       29.13 |
| Fargate `web`                                      | 0.25 vCPU, 0.5 GB                                |        9.47 |
| Fargate `admin`                                    | 0.25 vCPU, 0.5 GB                                |        9.47 |
| Fargate scheduled jobs + migrations                | two daily jobs of a few minutes                  |        0.10 |
| RDS PostgreSQL 16 + PostGIS                        | db.t4g.micro, Multi-AZ                           |       30.66 |
| RDS storage                                        | 20 GB gp3, Multi-AZ                              |        5.24 |
| RDS point-in-time backups (14 days)                | within the free allowance                        |        0.00 |
| AWS Backup daily snapshots (35 days, locked vault) | about 30 GB-month                                |        2.85 |
| KMS key (backup vault)                             | 1 key                                            |        1.00 |
| Application Load Balancer                          | 1 ALB, about 1 LCU                               |       23.29 |
| Public IPv4                                        | 4 tasks + ALB in 2 AZs = 6 addresses             |       21.90 |
| CloudWatch Logs (180 days) + 9 alarms              | 10 GB ingest, 5 GB of it free                    |        5.15 |
| S3 private + media                                 | 20 GB, about 100k PUT, 1M GET                    |        1.50 |
| CloudFront (media)                                 | 50 GB, 1M HTTPS requests                         |        6.65 |
| Data transfer out (ALB to Cloudflare)              | under 100 GB                                     |        0.00 |
| Secrets Manager                                    | 23 secrets                                       |        9.20 |
| SES                                                | 20,000 emails                                    |        2.00 |
| ECR                                                | about 5 GB of images (untagged expire in 7 days) |        0.50 |
| Cloud Map private DNS (web/admin to api)           | 1 zone                                           |        0.50 |
| **Production total**                               |                                                  |   **≈ 170** |

## Staging (single-AZ database, one task each)

| Line                                           | Sizing                   | USD / month |
| ---------------------------------------------- | ------------------------ | ----------: |
| Fargate api, worker + ClamAV, web, admin, jobs | same sizes as production |       59.34 |
| RDS PostgreSQL 16 + PostGIS                    | db.t4g.micro, single-AZ  |       15.33 |
| RDS storage                                    | 20 GB gp3                |        2.62 |
| AWS Backup snapshots                           | about 20 GB-month        |        1.90 |
| KMS key                                        | 1                        |        1.00 |
| Application Load Balancer                      | about 0.3 LCU            |       19.20 |
| Public IPv4                                    | 6 addresses              |       21.90 |
| CloudWatch Logs (180 days) + 9 alarms          | 3 GB ingest (free tier)  |        1.40 |
| S3, CloudFront, SES, ECR, Cloud Map            | small                    |        1.90 |
| Secrets Manager                                | 23 secrets               |        9.20 |
| **Staging total**                              |                          |   **≈ 134** |

## What the lean profile already avoids

| Option not taken                                                                 | Would cost (per environment)                                   |
| -------------------------------------------------------------------------------- | -------------------------------------------------------------- |
| NAT gateway instead of task public IPs                                           | about $41 per AZ + $0.056/GB, instead of $14.60 for 4 task IPs |
| Interface endpoints (ECR api, ECR dkr, Logs, Secrets Manager, SSM, SES) in 2 AZs | 6 × 2 × $0.013 × 730 = **$113.88** + $0.01/GB                  |
| ClamAV as its own Fargate service (0.5 vCPU, 3 GB) + its IPv4                    | about $29, instead of about $10 of extra worker memory         |
| db.t4g.small Multi-AZ instead of micro (production)                              | $61.32 instead of $30.66                                       |

## Cheaper options and their trade-offs

| Option                                                                                                                                                                                                                         |                                                   Saves | Trade-off                                                                                                                                                                                                                                                                                                                       |
| ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------: | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| **Staging on one EC2 box running the compose stack** (`infra/docker-compose.railway.yml`): t4g.large (8 GB; ClamAV alone needs about 3 GB) $32.70 + 40 GB gp3 $3.65 + 1 IPv4 $3.65 + S3 and logs about $2 + snapshots about $1 |                           about **$91** (staging ≈ $43) | Staging stops matching production: no ALB, RDS, task roles, Secrets Manager injection or CloudFront, so infrastructure faults show up first in production. Images must be built for arm64 (or use an x86 t3a box, not priced here). You patch the OS and own Postgres backups. One box, no redundancy (acceptable for staging). |
| **Stop staging outside working hours** (scheduled scale-to-0, about 12 h × 5 days)                                                                                                                                             |                                               about $35 | Staging is unavailable at night and on weekends; the ALB still bills. The first request after start waits for a cold start.                                                                                                                                                                                                     |
| **Fargate ARM64** (`cpu_architecture = "ARM64"`)                                                                                                                                                                               | about $26 per environment if the listed ARM price holds | CI must build linux/arm64 images, and the ClamAV image must have an arm64 build. Verify the ARM price first.                                                                                                                                                                                                                    |
| **Fewer secrets**: one Secrets Manager secret per consumer (api, worker, web, admin) holding JSON keys                                                                                                                         |                             about $7.60 per environment | Keeps per-service least privilege. Rotating one value rewrites the whole JSON document. One secret per environment would save $8.80 but lose least privilege.                                                                                                                                                                   |
| **Single-AZ production database at launch**                                                                                                                                                                                    |                                               about $18 | An AZ outage means hours down while restoring from PITR. Not recommended once residents depend on it.                                                                                                                                                                                                                           |
| **1-year Compute Savings Plan / RDS reserved instance**                                                                                                                                                                        |                                         not priced here | A commitment for 1 year; worth it after the sizes settle (about 3 months after launch).                                                                                                                                                                                                                                         |

## Things that will move the numbers

- **db.t4g.micro has 1 GiB of memory.** Watch `FreeableMemory` and the pool alarms. Moving production to
  db.t4g.small adds about $31 a month.
- **API autoscaling.** Each extra API task adds about $11 for compute plus $3.65 for its IPv4 address,
  while it runs.
- **Photo traffic** is the main variable cost: $0.109 per GB from CloudFront.
- **The INR bill** depends on the exchange rate on the invoice date. GST is 18%; it is recoverable as
  input tax credit if NivasGo is GST-registered.
