# NivasGo infrastructure (Terraform)

**One EC2 box per environment running the Compose stack, in `ap-south-2` (Hyderabad): ADR
[0033](../../docs/adr/0033-aws-ec2-compose-hosting.md).** The step-by-step runbook and the cost table come in
`docs/deploy/README.md` (later PR). The Fargate/RDS/ALB/Cloudflare code and the staging box this replaces are in
git history (last at commit `d830e25`).

**Status: written and validated, never applied.** `terraform fmt -check`, `init -backend=false` and `validate`
pass for all three roots (Terraform 1.14, `hashicorp/aws` 6.75.0, CI job `terraform`). `plan` has never run: it
needs AWS credentials and will surface what `validate` cannot (name clashes, service limits, SES sandbox).

```
infra/terraform/
  envs/shared          Route 53 zone, ECR repos (nivasgo/api, web, admin, deploy), GitHub OIDC provider, budgets USD 40/60
  envs/qa              qa.nivasgo.com      t4g.small 20 GB, logs 14 days, no snapshots
  envs/prod            nivasgo.com (+www)  t4g.medium 40 GB, logs 180 days (validated >= 180), daily snapshots x7
  modules/environment  composes the modules below for one environment
  modules/server       VPC (1 public subnet, no NAT), SG 80/443 in, EC2 (Ubuntu 24.04 arm64, IMDSv2, encrypted gp3,
                       no key pair, SSM), Elastic IP, site A records, log group, DLM snapshots, instance role,
                       SSM placeholders
  modules/storage      nivasgo-<env>-media / -docs (Object Lock) / -backups: public access blocked, SSE, lifecycle;
                       GuardDuty Malware Protection for S3 on docs (raw/, photos/, files/; tags the verdict)
  modules/cdn          media.<site>: ACM cert in us-east-1 (DNS-validated), CloudFront + OAC, media bucket policy
  modules/ses          SES domain identity (ses_region), DKIM, MAIL FROM mail.<site>, DMARC p=none
  modules/monitoring   SNS e-mail topic; alarms disk > 80 %, memory > 85 %, CPU credits low, status check; auto-recover
  modules/deploy-role  GitHub Actions role per environment (OIDC)
```

## Order and commands

State lives in an S3 bucket Srini creates by hand (versioned, encrypted, public access blocked); locking is an
S3 lock file (`use_lockfile = true`), no DynamoDB. Each root has its own key. PowerShell, from the root's folder:

```powershell
terraform init -backend-config="bucket=<state bucket>" -backend-config="key=nivasgo/shared/terraform.tfstate" `
  -backend-config="region=ap-south-2"
Copy-Item shared.tfvars.example shared.tfvars   # fill in; *.tfvars is git-ignored
terraform plan -var-file=shared.tfvars -out=shared.tfplan
terraform apply shared.tfplan
```

1. `envs/shared`. Then set the registrar's name servers to the `name_servers` output and wait for DNS.
2. `envs/qa` (key `nivasgo/qa/terraform.tfstate`), then `envs/prod` (key `nivasgo/prod/terraform.tfstate`). They
   look up the zone and the OIDC provider by name.
3. Confirm the SNS and budget e-mail subscriptions; request SES production access.
4. Set every `/nivasgo/<env>/*` parameter (below), then deploy from GitHub Actions.

Without Terraform installed (Git Bash): `MSYS_NO_PATHCONV=1 docker run --rm -v "$(pwd -W):/tf" -w /tf/envs/qa
hashicorp/terraform:1.14 init -backend=false`, then `validate`, and `fmt -check -recursive /tf`.

## Secrets and settings (SSM Parameter Store)

Every runtime variable of `deploy/.env.example` is `/nivasgo/<env>/<VAR_NAME>`; `deploy/fetch-env.sh` turns the
path into `/opt/nivasgo/.env`. Terraform writes two kinds (`modules/environment`):

- **Settings** (String, real values): the non-secret `[required]` values it knows: `APP_ENV`, `SITE_DOMAIN`,
  `TOTP_REQUIRED`, `S3_REGION`, `S3_PUBLIC_ENDPOINT_URL`, the three bucket names, `MEDIA_CDN_URL`, `S3_LOCK_DAYS`,
  `EMAIL_ADAPTER`, `EMAIL_FROM`, `SES_REGION`; on QA also the log adapters, allowlist mode and simulated
  payments and maps (`ssm_settings` in `envs/qa`). Change them in Terraform (tfvars), not by hand.
- **Placeholders** (`CHANGE_ME`, write-only `value_wo`, so the state never holds a real value and applies never
  overwrite one): every `[secret]` (SecureString: `POSTGRES_PASSWORD`, the three DB login passwords,
  `APP_SECRET`, `JWT_KEYS`, `TOTP_ENCRYPTION_KEY`, Turnstile, provider credentials), `TURNSTILE_SITE_KEY`, provider
  ids, and on PROD the provider choices and DLT ids. `fetch-env.sh` skips a parameter still at `CHANGE_ME`, so
  an unused provider's placeholder is harmless; `deploy.sh` refuses to start while a `[required]` one is unset.

Set values from a file, never on the command line:
`aws ssm put-parameter --name /nivasgo/qa/APP_SECRET --type SecureString --overwrite --value file://v.txt`.
Not in SSM: what `deploy/docker-compose.yml` and `compose.<env>.yml` fix themselves (database URLs built from the
passwords, proxy CIDRs, `ORIGIN_CHECK`, internal URLs, malware scanner).

## IAM boundaries

- **Instance role** (`modules/server/iam.tf`): SSM `GetParameter(s)/ByPath` on `/nivasgo/<env>/*` only, with an
  explicit Deny on every other parameter (`AmazonSSMManagedInstanceCore` allows `ssm:GetParameter` on `*` and the
  `aws/ssm` key policy lets account principals decrypt through SSM, so the Deny is the real boundary); `kms:Decrypt`
  only via SSM for its own parameter ARNs. Its own three buckets; never `DeleteObjectVersion`, governance bypass or
  bucket-setting changes. On docs it may read object tags (the GuardDuty malware verdict) but never write or delete
  one, so the app cannot mark a file clean itself. SES send as its own identity only. ECR pull from `nivasgo/*`. Logs to its own group,
  metrics in `CWAgent`. IMDS hop limit 2 so the api, worker and backup containers can use the role.
- **Deploy roles** (`modules/deploy-role`): trust only `repo:NivasGo/nivasgo` tokens whose `sub` names the
  environment and the workflow at its ref (the repo's OIDC subject template includes `job_workflow_ref`; runbook
  step 10). QA: `deploy-qa.yml` or `rollback.yml` on `refs/heads/main`. PROD: `deploy-prod.yml` or `rollback.yml`
  on `refs/tags/v*`. QA may push to `nivasgo/*`; PROD may describe/pull and re-tag (`ecr:PutImage`, no layer upload). Both may `ssm:SendCommand` with `AWS-RunShellScript` only on instances tagged `nivasgo:env=<env>`,
  and read command results.
- **Malware scan role** (`modules/storage/malware_protection.tf`, `nivasgo-<env>-malware-scan`): assumed only by
  `malware-protection-plan.guardduty.amazonaws.com` from this account. The AWS template, narrowed: read and tag
  objects under the scanned prefixes only, the bucket's EventBridge notification setting, the validation object,
  ListBucket, and only the `DO-NOT-DELETE-AmazonGuardDutyMalwareProtectionS3*` managed EventBridge rule. No KMS
  (SSE-S3). No GuardDuty detector is created: the plan runs as an independent feature (no findings, no
  account-wide GuardDuty charges); the app alerts from the tag.
- **ECR**: immutable SHA tags, last 20 images kept; images tagged `v*` (releases) are protected first, so the
  deploy-prod workflow should add the `v*` tag to the images it deploys.

## Contract with `deploy/` (app-side PR)

- `user_data` embeds `deploy/bootstrap.sh` from the checkout at apply time (`bootstrap_script_path`, gzipped, 16 KB
  limit). The file comes with the app-side deploy PR: `validate` passes without it, but `plan` stops with a clear
  error until it exists. user_data runs once; later changes to it never replace the box (`ignore_changes`).
- First boot writes `/etc/nivasgo/instance.env` (`NIVASGO_ENV`, `AWS_REGION`, `SITE_DOMAIN`, `NIVASGO_SSM_PATH`,
  `NIVASGO_ECR_REGISTRY`, `NIVASGO_LOG_GROUP`, `NIVASGO_CLOUDWATCH_AGENT_CONFIG`), exports it, and runs
  `/opt/nivasgo/bootstrap.sh <env>` as root. Log: `/var/log/nivasgo-bootstrap.log`.
- The CloudWatch agent config is the SSM parameter `AmazonCloudWatch-nivasgo-<env>` (outside `/nivasgo/<env>/`, so
  `fetch-env.sh` skips it): `amazon-cloudwatch-agent-ctl -a fetch-config -m ec2 -c ssm:AmazonCloudWatch-nivasgo-<env> -s`.
  The disk and memory alarms rely on its metric names and InstanceId aggregation.
- Instance tags `Name=nivasgo-<env>`, `nivasgo:env=<env>`, `nivasgo:role=app`; log group `/nivasgo/<env>/app`;
  backups bucket prefixes `walg/`, `pgdump/daily/`, `pgdump/monthly/` (lifecycle backstops at 40 and 400 days).

## What costs money

Nothing has been created. Ask before applying (CLAUDE.md). About USD 45 a month for both environments (ADR 0033):
two t4g instances with gp3 volumes, two Elastic IPs (public IPv4), the Route 53 zone, CloudWatch alarms and logs,
S3, CloudFront, SES, ECR storage and PROD snapshots; GuardDuty Malware Protection for S3 is per object and GB
scanned and stays inside its free tier at our volume (docs/deploy/README.md). Budgets e-mail at USD 40 and 60.
