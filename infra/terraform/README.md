# NivasGo infrastructure (Terraform / OpenTofu)

**Hosting is in India (ADR 0030): every data-holding resource in `ap-south-1`; Cloudflare is the edge only.
Lean profile by default; monthly costs line by line in `docs/ops/aws-cost-estimate.md`.**

**Status: written and validated, not applied.** No cloud resource has been created from this code and no
credentials exist yet. `tofu init -backend=false`, `tofu validate` and `tofu fmt -check` pass for all three
environments (OpenTofu 1.13.9, providers pinned: `hashicorp/aws` 6.72.0, `cloudflare/cloudflare` 5.29.0).
`plan` has never run: it needs real AWS and Cloudflare credentials, and will surface problems `validate`
cannot see (e.g. Cloudflare plan limits, instance-class availability in the chosen region).

```
infra/terraform/
  modules/network    VPC, 2 AZs, public + private subnets, NAT off by default, S3 gateway endpoint, security groups
  modules/database   RDS PostgreSQL 16 (KMS, PITR, Multi-AZ option), parameter group, AWS Backup plan
  modules/app        ECR, ECS Fargate (api, worker + ClamAV sidecar, web, admin), scheduled jobs, migrate task, ALB,
                     Secrets Manager + SSM settings, IAM, CloudWatch logs and alarms, SNS
  modules/app/service  the one reusable "container on Fargate" module (task definition + service)
  modules/storage    AWS S3 private (versioning + Object Lock) and media buckets, lifecycle, CORS, CloudFront for media
  modules/edge       Cloudflare DNS, TLS/HSTS zone settings, WAF custom rules, rate limits
  envs/staging-box   staging NOW: one EC2 box running the compose stack (demo data only; docs/runbooks/launch-plan.md)
  envs/staging       production-shaped Fargate staging (not used before launch)
  envs/production    root module (production defaults), created 3-4 weeks before launch
```

**Sequence (ADR 0030, `docs/runbooks/launch-plan.md`):** staging runs on `envs/staging-box` until 3–4 weeks
before launch; then `envs/production` is created and gets a dress rehearsal before any real user. Tasks run on
**ARM64** (Graviton) by default (`cpu_architecture`); push linux/arm64 images (`deploy-and-smoke.md`).

## Before the first apply

1. **Ask before anything paid** (CLAUDE.md). The list is under "What costs money" below.
2. AWS account, an IAM identity for Terraform, and an S3 bucket for state (versioned, encrypted,
   public access blocked). The state holds resource ids and the ARNs of secrets, never secret values.
3. Cloudflare: the zone exists in the account; an API token with Zone (DNS, Zone Settings, WAF/Rulesets)
   edit permissions, exported as `CLOUDFLARE_API_TOKEN` (no Account/R2 permission any more).
4. ACM certificate in the same region as the ALB for the web, admin and api hostnames (DNS validation
   through Cloudflare); its ARN goes in `certificate_arn`. Cloudflare connects to the ALB in SSL mode
   _Full (strict)_, so the certificate must be valid for those names.
   A second ACM certificate for `media.<domain>` **in us-east-1** (CloudFront requires it; it holds no data);
   its ARN goes in `media_certificate_arn`.
5. Images pushed to ECR with an immutable tag (`image_tag`): `apps/api/Dockerfile`, `apps/web/Dockerfile`
   and `apps/admin/Dockerfile` (Next.js standalone, uid 1000, ports 3100/3101, read-only root filesystem).
   The web/admin images take no build args; all their settings are runtime (`docs/runbooks/deploy-and-smoke.md`).
   On a first apply the ECR repositories must exist before the images: apply with
   `-target=module.app.aws_ecr_repository.this`, push, then apply everything.

## Init, plan, apply

PowerShell, from `infra/terraform/envs/staging` (same for production). `tofu` and `terraform` are
interchangeable here.

```powershell
tofu init `
  -backend-config="bucket=<state bucket>" `
  -backend-config="key=nivasgo/staging/terraform.tfstate" `
  -backend-config="region=ap-south-1"
Copy-Item staging.tfvars.example staging.tfvars   # fill in; *.tfvars is git-ignored
tofu plan -var-file=staging.tfvars -out=staging.tfplan
tofu apply staging.tfplan
```

State locking uses an S3 lock file (`use_lockfile = true`), no DynamoDB table.

Without OpenTofu installed, the same checks run in Docker (Git Bash):

```bash
MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W)/infra/terraform:/tf" -w /tf/envs/staging \
  ghcr.io/opentofu/opentofu:1.13.9 init -backend=false
# ... then `validate`, and `fmt -check -recursive /tf`
```

## After the first apply (one-off, out of band)

1. **Secret values.** Terraform creates four empty secrets, one per consumer: `nivasgo/<env>/api`,
   `nivasgo/<env>/worker`, `nivasgo/<env>/web`, `nivasgo/<env>/admin`. Each holds a JSON object; the
   `secrets` output lists the keys each one must hold. Write each from a file, never the command line, so
   values stay out of shell history, and never in tfvars:
   `aws secretsmanager put-secret-value --secret-id nivasgo/<env>/api --secret-string file://api.json`.
   Keys shared by api and worker (`APP_SECRET`, `JWT_KEYS`, `TOTP_ENCRYPTION_KEY`, the provider keys) must
   have the same value in both; `DATABASE_URL` differs (api login vs worker login). `ORIGIN_SHARED_SECRET`
   is in all four. Changing one value rewrites the whole JSON document; then redeploy the services that read
   it (ECS reads secrets only at task start). ECS cannot start a task whose secret lacks a referenced key:
   the core keys must be present before the services start, and an optional key is injected only once it is
   listed in `enabled_optional_secrets` (env var names, e.g. `"MSG91_AUTH_KEY"`).
2. **Database login users** (docs/runbooks/database-roles.md). The schema owner is the migration login
   `nivasgo_migrator`, not the RDS master user `nivasgo_owner`: RDS manages and rotates the master password on
   its own (`manage_master_user_password`), and only the one-off **db-setup** task ever reads it, through its
   own execution role. Put the URLs in the secrets, each with a fresh random password (`openssl rand -hex 24`):
   `MIGRATION_DATABASE_URL` for `nivasgo_migrator` in the api secret; `DATABASE_URL` for `nivasgo_api_login`
   (api secret) and `nivasgo_worker_login` (worker secret). Use `sslmode=require` (the parameter group forces
   TLS). Then, once per new database, run the db-setup task (`tofu output db_setup_task_definition`), then the
   migrations (step 3), then the migrate task once more with the command `python -m scripts.db_login_roles`:
   it creates the login users from those URLs and sends only SCRAM verifiers (RDS logs DDL, so never type
   `CREATE ROLE ... PASSWORD`). The commands: `docs/runbooks/launch-plan.md`, rebuild script step 6.
3. **Each deploy:** run the migrate task, then update the services:
   ```bash
   aws ecs run-task --cluster nivasgo-<env> --task-definition nivasgo-<env>-migrate --launch-type FARGATE \
     --network-configuration "awsvpcConfiguration={subnets=[<private_subnet_ids>],securityGroups=[<worker_security_group_id>]}"
   ```
   `python -m scripts.sync_templates` (go-live checklist) runs the same way with the **worker** task
   definition and a command override, so it connects as the worker login, not the owner.
4. `ALTER DATABASE nivasgo SET nivasgo.environment = '<env>'` (go-live-config.md, DATABASE_URL note).
5. Confirm the SNS e-mail subscription if `alarm_email` is set.

## What each requirement became

| Area          | Implementation                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                                   |
| ------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Region        | `region` default `ap-south-1` (Mumbai), ADR 0030 data residency. `ap-south-2` (Hyderabad) is the documented alternative; check Fargate, RDS PostgreSQL 16 + PostGIS, AWS Backup and SES there before switching.                                                                                                                                                                                                                                                                                                                                                                                                                  |
| RDS           | PostgreSQL 16, gp3, KMS (customer key, rotation on), `deletion_protection`, PITR (14 days prod / 7 staging), `copy_tags_to_snapshot`, final snapshot, Multi-AZ in production only, `manage_master_user_password`, TLS forced, slow queries > 500 ms logged **without bound parameter values** (`log_parameter_max_length = 0`), `log_statement = ddl`, connections logged, `postgresql`/`upgrade` logs exported to CloudWatch (180 days, CERT-In).                                                                                                                                                                               |
| AWS Backup    | Vault (KMS, governance-mode lock: min 7 / max 365 days), daily plan at 21:00 UTC (02:30 IST), 35-day retention, selection = the DB.                                                                                                                                                                                                                                                                                                                                                                                                                                                                                              |
| S3            | `nivasgo-private` / `nivasgo-media` (staging: `-staging` suffix) in ap-south-1. Private: versioning, Object Lock (no default retention; the API sets GOVERNANCE retention per object on `files/` for `S3_LOCK_DAYS`), SSE, public access blocked, TLS-only policy, noncurrent versions expire after 1 day, `quarantine/` after 30 days, CORS for presigned PUTs. Media: private bucket read only by CloudFront (OAC) on `media.<domain>` (Cloudflare DNS-only CNAME). The task role has no keys, cannot delete versions, bypass retention or change bucket settings.                                                             |
| Secrets       | One `aws_secretsmanager_secret` per consumer (api, worker, web, admin) holding JSON keys (S variables of go-live-config.md; separate API/worker DB URLs). No `aws_secretsmanager_secret_version`. Non-secret settings: SSM `String` parameters under `/nivasgo/<env>/{api,web,admin}/`. Task definitions use `secrets` (valueFrom `<arn>:<key>::`) and reference only the keys their task needs; the execution role can read this environment's four secrets and SSM path.                                                                                                                                                       |
| ECS           | Fargate cluster; api, worker (+ ClamAV sidecar on localhost:3310), web, admin from one module; public subnets with a public IP when there is no NAT (ingress only from the ALB/other task SGs), private subnets otherwise; non-root users; read-only root filesystem for every API-image task (`/tmp` is a task-local volume); circuit-breaker rollback. API autoscaling 1–3 on CPU 70% (production). Jobs `cleanup` and `vacancy_ping`: own task definitions (API image, job command) started by EventBridge Scheduler (Asia/Kolkata). One-off `migrate` task with `MIGRATION_DATABASE_URL`. ECR: immutable tags, scan on push. |
| ALB           | HTTPS only (TLS 1.2/1.3 policy), host-header routing, unknown hosts 404, health checks `/v1/health` (api), `/robots.txt` (web), `/` 200–399 (admin). Security group: 443 from Cloudflare IPv4 ranges only (`cloudflare_ip_ranges`).                                                                                                                                                                                                                                                                                                                                                                                              |
| Network       | VPC, 2 AZs, public + private subnets, **no NAT by default** (`nat_gateway_count = 0`; 1 or 2 to move tasks to private subnets), free S3 gateway endpoint. Task egress: 443 anywhere, 5432 to the DB SG, 8000 web/admin to api. RDS 5432 only from api and worker/job SGs, private subnets with no route out.                                                                                                                                                                                                                                                                                                                     |
| Edge          | Proxied CNAMEs for web, admin, api. Zone: min TLS 1.2, TLS 1.3, Always HTTPS, SSL Full (strict), HSTS via the `security_header` zone setting (1 year, subdomains, no preload). WAF custom rules: block unused methods, block scanner paths, managed challenge for the admin hostnames outside `admin_allowed_countries` (`["IN"]`). Rate limits: `/v1/auth/*` 20 / 10 s per IP → block 60 s; `/v1/search*` 300 / 60 s → block 60 s.                                                                                                                                                                                              |
| Observability | CloudWatch logs **180 days** (CERT-In; validation refuses less); alarms on ALB 5xx rate, API p95 (`TargetResponseTime`), RDS CPU and free storage → SNS (+ optional e-mail). `otel_exporter_endpoint` → SSM `OTEL_EXPORTER_OTLP_ENDPOINT` only when non-empty (empty = off). The API does not read it yet.                                                                                                                                                                                                                                                                                                                       |

## Decisions and limits to know

**S3 Object Lock on `files/` only (ADR 0030).** The private bucket has versioning and Object Lock, with no
default retention. The API locks each `files/` object (GOVERNANCE, `s3_lock_days`: staging 7, production 29)
when it writes it:

- **DPDP erasure:** a deleted locked object disappears for the app at once (delete marker); its locked
  version expires within a day of its retain-until date, so up to `S3_LOCK_DAYS + 1` days. _To confirm with
  counsel._
- `raw/` (EXIF originals, ID PDFs) and `photos/` are never locked, so their deletes take effect; their
  noncurrent versions expire after `noncurrent_version_days` (1).
- No lock on the media bucket: a rejected or deleted photo leaves CloudFront at its TTL (invalidate with
  the `s3_buckets.media_distribution_id` output when needed).
- Restoring a deleted or overwritten file: `docs/runbooks/backup-and-restore.md` (break-glass administrator identity).

**One Cloudflare zone, one owner of zone-wide rules.** A zone has a single entry-point ruleset per phase,
so only production (`manage_cloudflare_zone = true`) manages TLS settings, HSTS, WAF and rate limits;
staging sets it false and is covered by production's rules (list staging's admin host in
`waf_admin_hostnames`). Use hostnames one level below the zone (`staging-api.<domain>`, not
`api.staging.<domain>`): the free Universal SSL certificate covers only `*.<domain>`; deeper names need
Advanced Certificate Manager (paid).

**Cloudflare plan limits (verify against current docs before apply):**

- Free: 5 custom WAF rules (we use 3), **1 rate-limiting rule, period 10 s, mitigation 10 s**, and rate-limit
  expressions limited to the URI path. The default `rate_limits` (two rules, 60 s period/timeout) need
  **Pro or higher**. **Decision (2026-12-02): production uses Pro** (managed WAF on, default rate limits,
  `production.tfvars.example`); the Free-plan variant (auth rule only, 10 s) is kept in
  `staging.tfvars.example` for a staging zone of its own.
- The Cloudflare Managed Ruleset (`enable_managed_waf`) needs **Pro (paid)**; default `false`, `true` in the
  production example.
- HEAD is allowed by the method rule (monitors and caches use it), in addition to the listed methods.

**Other choices:**

- The API service runs `uvicorn` directly, not the image CMD (which also runs migrations and would need
  the schema owner's credentials). Migrations are the separate migrate task.
- **No NAT gateway** (lean profile): tasks have public IPs in public subnets, but no security group admits
  anything from the internet to a task; only the ALB SG and the web/admin SG (to api:8000) do. Interface
  endpoints were priced and rejected (about $114 a month per environment, `docs/ops/aws-cost-estimate.md`).
- web/admin reach the API through private DNS (`api.<env>.nivasgo.internal:8000`, Cloud Map), so the API
  security group also admits 8000 from the web/admin group. That is the only non-ALB path to the API.
- Every task, web and admin included, runs with a read-only root filesystem and a task-local `/tmp`.
  The Next.js images keep Next's caches in memory (`experimental.isrFlushToDisk = false`), so they write
  nothing under `.next`.
- `cleanup` already runs inside the worker every 10 minutes; the scheduled run (daily 03:00 IST) is a
  backstop. `vacancy_ping` runs daily at 10:00 IST (its dedupe key makes it weekly per property).
- ECS services ignore `desired_count` drift after creation (autoscaling owns it); change counts with
  autoscaling limits or `aws ecs update-service`.
- The SES task-role permission is `ses:SendEmail`/`SendRawEmail` on `*`; narrow it to the verified
  identity once it exists.
- ALB access logs, VPC flow logs, Container Insights and GuardDuty are **off** (all paid); turn on as
  needed.

## What costs money (nothing has been created)

Ask before applying (CLAUDE.md: "Ask before adding any paid service or new infrastructure"). Line-by-line
prices with sources and dates, and cheaper options: **`docs/ops/aws-cost-estimate.md`** (before 18% GST:
staging box about USD 42 a month now; box + production about USD 177 from 3–4 weeks before launch).

| Item                                                                                                      | Staging                                                                        | Production                                            |
| --------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------ | ----------------------------------------------------- |
| RDS                                                                                                       | db.t4g.micro, single-AZ, 20 GB gp3                                             | db.t4g.micro **Multi-AZ**, 20 GB gp3 (grows to 100)   |
| Fargate (ARM64)                                                                                           | api 0.25/1 GB, worker 0.5/4 GB (+ ClamAV), web and admin 0.25/0.5 GB, one each | same; api autoscales 1–3                              |
| NAT gateways                                                                                              | none (lean profile)                                                            | none                                                  |
| Public IPv4                                                                                               | 4 tasks + ALB                                                                  | same                                                  |
| ALB, Secrets Manager (4), KMS (1), AWS Backup, CloudWatch (180 days), S3, CloudFront, SES, ECR, Cloud Map | small                                                                          | small                                                 |
| Cloudflare                                                                                                | covered by production's zone                                                   | **Pro plan** (decided): managed WAF, 60 s rate limits |
