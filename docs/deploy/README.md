# Running NivasGo on AWS (QA and PROD): runbook for Srini

One EC2 box per environment in **ap-south-2 (Hyderabad)**, running the Compose stack in `deploy/`
([ADR 0033](../adr/0033-aws-ec2-compose-hosting.md)). QA is `qa.nivasgo.com`, PROD is `nivasgo.com`. Admin is
`admin.<domain>`, photos come from `media.<domain>` (CloudFront), and the API is `<domain>/api`.

Details live elsewhere: Terraform in [`infra/terraform/README.md`](../../infra/terraform/README.md), the stack in
[`deploy/README.md`](../../deploy/README.md), every variable in [`deploy/.env.example`](../../deploy/.env.example).
Nothing has been created in AWS yet; Claude never runs `terraform apply`.

## Expected cost (USD a month, before 18% GST)

| Part             | About      | What                                                                                               |
| ---------------- | ---------- | -------------------------------------------------------------------------------------------------- |
| PROD             | ~14–17     | t4g.small (standard credits), 30 GB gp3, Elastic IP, S3, CloudFront, logs (180 days), 7 snapshots  |
| QA while off     | ~5.50      | 20 GB gp3 + Elastic IP only (infra.yml qa-stop / qa-start); about 0.02 an hour while it runs       |
| Shared           | 3.30       | Route 53 zone, ECR images, CloudWatch alarms, SES                                                  |
| Malware scanning | 0.00       | GuardDuty Malware Protection for S3, QA + PROD inside the shared free tier (below)                 |
| Total            | **~23–26** | Srini's cap is $20 (2027-01-01): `plan-prod` prints the exact PROD figures from the AWS Price List |

Messages are extra and per use: DLT SMS, WhatsApp, SES beyond the free tier. QA sends only to the allowlist.

**Malware scanning (GuardDuty Malware Protection for S3, ADR 0033).** Billed per object evaluated and per GB
scanned. Free tier: 1,000 objects + 1 GB a month per account and region; QA and PROD share it (one account, one
region). Rates used: us-east-1, $0.215 per 1,000 objects and $0.09 per GB (ap-south-2 prices were not readable;
expect them to be similar or a little higher). Every photo is scanned as 4 objects (the raw upload, then the
processed photo and its two smaller widths), another image as 2 (raw + processed), a PDF as 1.

| Volume (QA + PROD a month)                                                  | Objects | GB    | USD a month |
| --------------------------------------------------------------------------- | ------- | ----- | ----------- |
| Expected: 150 photos (3.5 MB raw + 0.5 MB processed) + 150 documents (1 MB) | ~825    | ~0.75 | **0.00**    |
| 10x: 1,500 photos + 1,500 documents                                         | ~8,250  | ~7.5  | **~2.15**   |
| The expected volume if the free tier did not apply                          | ~825    | ~0.75 | ~0.24       |

10x: (8,250 - 1,000) x $0.215/1,000 = $1.56, plus (7.5 - 1) GB x $0.09 = $0.59. Reading the verdict tag is one S3
GET request per check (fractions of a cent). There is no ClamAV container any more, so the instance sizes do not
change.

## 1. One-time AWS setup

**How it runs (same method as SaaradhiGo).** No AWS key lives on any PC or in GitHub. Srini deploys one
CloudFormation template once (as a StackSet from the management account); after that every step below runs in GitHub Actions (`.github/workflows/infra.yml`,
main only, environment `infra`) through OIDC:

Srini signs in to the management account as root. Root cannot "Switch role" (AWS IAM docs), so the bootstrap
needs no role switch and no IAM user: Organizations enables the Region for the member account and a
service-managed StackSet deploys the template into it. Every click below works as root; none needs a non-root user.

1. **Organizations features and trusted access** (management account, any Region):
   - AWS Organizations → Settings: "Feature set" must say **All features** (it does for an organization that
     created accounts with `OrganizationAccountAccessRole`; if it says Consolidated billing, stop and tell Claude).
   - AWS Organizations → Services → **AWS Account Management** → Enable trusted access → confirm.
   - CloudFormation → StackSets → banner "Enable trusted access with AWS Organizations" → **Activate trusted
     access** (if no banner: Organizations → Services → CloudFormation StackSets → Enable trusted access).
2. **Enable Asia Pacific (Hyderabad) in both accounts.**
   - Member: AWS Organizations → AWS accounts → `338460632709` → tab **Account settings** → Regions → select
     **Asia Pacific (Hyderabad) ap-south-2** → Actions → **Enable** → confirm. Status goes Enabling → Enabled
     (minutes, at worst hours).
   - Management: top-right account menu → **Account** → AWS Regions → Asia Pacific (Hyderabad) → **Enable**.
     StackSets deploy into an opt-in Region only when the management account has it enabled too. It costs
     nothing by itself.
3. **Deploy the template as a StackSet** once both show Enabled. Region selector → **Asia Pacific
   (Hyderabad)** → CloudFormation → StackSets → **Create StackSet**:
   - Permissions: **Service-managed permissions**. Template is ready → Upload a template file →
     `infra/bootstrap/github-infra.yml` → Next.
   - StackSet name `nivasgo-github-infra`; leave both parameters at their defaults → Next.
   - Options: leave as is; Execution configuration **Inactive** → Next.
   - Deployment targets: **Deploy to organizational units** → enter the OU id that holds `338460632709`
     (AWS Organizations → AWS accounts shows it; `r-xxxx` if the account sits at the Root) → Account filter
     type **Intersection** → account `338460632709`. **Automatic deployment: Deactivated.**
   - Regions: **Asia Pacific (Hyderabad)** only. Deployment options: defaults → Next.
   - Tick "I acknowledge that AWS CloudFormation might create IAM resources with custom names" → Submit.
   - StackSet → tab **Stack instances**: wait for `338460632709 / ap-south-2` = **CURRENT**. If it says
     OUTDATED, the Status reason says why (tell Claude). The stack in the member account is named
     `StackSet-nivasgo-github-infra-<id>`; it creates the GitHub OIDC provider, the state bucket
     `nivasgo-tfstate-338460632709` and the role `nivasgo-github-infra` (admin of the NivasGo account except
     itself, this stack, the organization and anything PROD).
4. GitHub environment `infra` (main only): variable `AWS_INFRA_ROLE_ARN` = the stack's `InfraRoleArn` output, secret
   `ALERT_EMAIL` = where AWS alarm and budget e-mails go. The role ARN is fixed
   (`arn:aws:iam::338460632709:role/nivasgo-github-infra`) and already set.
5. Then `gh workflow run infra.yml -f task=<check | plan-shared | apply-shared | plan-qa | apply-qa | qa-secrets |
ses-request | status>` in that order. `envs/shared` runs with `create_github_oidc_provider = false` (the stack
   made the provider). Activating the `Project` cost allocation tag stays a console click in the management
   account (step 2 below).

The numbered steps below are the same work done by hand with an admin profile, for reference.

The AWS account is Srini's existing one, shared with other products. NivasGo adds its own resources (every name
starts with `nivasgo`, every resource is tagged `Project=nivasgo`) and touches nothing else in the account.

1. **Sign in with your existing admin login, never the root user.** Use the IAM Identity Center (or IAM) admin
   user you already have, with MFA on. If that login has no MFA yet, add it first (IAM Identity Center → Users →
   you → MFA devices, or IAM → Users → you → Security credentials). Root stays locked away with its own MFA.
2. **Point the CLI at that login.** In PowerShell, using your existing profile (`aws configure list-profiles`
   shows it; create one with `aws configure sso` if needed):

   ```powershell
   $env:AWS_PROFILE = "<your admin profile>"
   aws sso login                       # only for an Identity Center profile
   aws sts get-caller-identity         # must show your admin user/role, not "root"
   ```

   Every `aws` and `terraform` command below uses that profile. Set `$env:AWS_PROFILE` again in each new window.

   **Does the account already have a GitHub OIDC provider?** Another product may have created it; an account
   can hold only one per URL.

   ```powershell
   aws iam list-open-id-connect-providers --query "OpenIDConnectProviderList[].Arn" --output text
   ```

   If one ends in `oidc-provider/token.actions.githubusercontent.com`, check that it accepts the audience
   NivasGo uses:
   `aws iam get-open-id-connect-provider --open-id-connect-provider-arn <that ARN> --query ClientIDList`
   must include `sts.amazonaws.com`. If it does not, stop and tell Claude; don't change another product's
   provider. Then put `create_github_oidc_provider = false` in `shared.tfvars`: Terraform looks the provider up
   and outputs its ARN instead of creating one. No provider listed: leave it `true`.

   **Activate the `Project` cost allocation tag at least a day before you rely on the budget e-mails.** The two
   budgets count only costs tagged `Project=nivasgo`. Billing and Cost Management → Cost allocation tags → User-defined
   → select `Project` → Activate. The tag appears in that list only after the first tagged resource exists (apply
   `envs/shared` first), and AWS takes up to 24 hours to start counting it. Until then the budgets show 0 and no
   e-mail is sent. Costs with no tag (tax, support plans, some data transfer) are not in these budgets; look at
   the account's Bills page once a month for those.

3. **Terraform state bucket:** create one S3 bucket by hand in ap-south-2, e.g. `nivasgo-tfstate-<random>`:
   - versioning on;
   - default encryption on;
   - all public access blocked.

   Locking uses a lock file in that bucket; no DynamoDB.

4. **Apply `infra/terraform/envs/shared`.** It creates the Route 53 zone, the ECR repositories, the budgets and,
   unless you set `create_github_oidc_provider = false` (step 2), the GitHub OIDC provider. Commands: `infra/terraform/README.md`, "Order and commands".
5. **Name servers:** at your registrar, set the name servers for `nivasgo.com` to the four from the `name_servers`
   output. Wait until `nslookup -type=NS nivasgo.com` shows them (minutes to a few hours).
   - **nivasgo.in (PROD only, redirect to nivasgo.com):** buy `nivasgo.in` at a registrar (Srini). Step 4 also created its
     zone; set the registrar's name servers for `nivasgo.in` to the four from the `redirect_name_servers` output of
     `envs/shared` and wait for propagation. The apex and `www` A records are created by `envs/prod` (so the
     redirect works once PROD is applied and deployed); Caddy on the PROD box gets its own certificates and answers
     with a 301. QA has no `.in` name. Check: `curl -sI http://nivasgo.in` and `curl -sI "https://www.nivasgo.in/x?y=1"`
     both return `301` with `location: https://nivasgo.com/x?y=1`.
6. **Apply `envs/qa`.** Do PROD later, when you are ready to run it (it starts costing from that day).
   - **Before the first apply:** open the GuardDuty console with the region set to **Asia Pacific (Hyderabad)
     ap-south-2** and check that **Malware Protection for S3** is offered there (left menu). AWS says it runs in
     every region GuardDuty does; if it is missing, stop and tell Claude (the plan resource would fail).
     Do not "Enable GuardDuty" itself: Terraform creates only the S3 malware plan (no detector, no other charges).
   - **After the apply:** GuardDuty → Malware Protection for S3 → Protected buckets shows `nivasgo-qa-docs` as
     **Active**, tagging on, prefixes `raw/`, `photos/`, `files/`. go-live-config step 23 has the EICAR test.
7. **Confirm the e-mails:** click the links AWS sends for the alarm topic and the budgets.
8. **SES:** the domain verifies by itself through the DKIM records Terraform wrote (SES console → Identities shows
   "Verified"). Then ask for production access (SES console → Account dashboard → Request production access):
   - Use case: transactional (login codes, booking and rent notices).
   - Expected volume: under 1,000 a day.

   Until AWS approves, SES sends only to verified addresses.

9. **Secrets:** every `/nivasgo/qa/*` parameter that shows `CHANGE_ME` needs a real value.
   - List them: `aws ssm get-parameters-by-path --path /nivasgo/qa --query "Parameters[].Name"`.
   - Set each value from a file, never typed on the command line:
     `aws ssm put-parameter --name /nivasgo/qa/APP_SECRET --type SecureString --overwrite --value file://v.txt`
     and then delete `v.txt`.
   - What each one is: `deploy/.env.example`. How to generate keys: `docs/runbooks/secrets-and-keys.md`.
   - A parameter still at `CHANGE_ME` is skipped. The deploy stops and names any `[required]` one you missed.
10. **GitHub.** The AWS deploy roles check two things in every GitHub token:
    - the environment (`qa` or `prod`);
    - the exact workflow and branch or tag: QA accepts only `deploy-qa.yml` or `rollback.yml` on `main`, PROD only
      `deploy-prod.yml` or `rollback.yml` on a `v*` tag.

    For that, GitHub must put the workflow in the token's subject. Run this once, from any terminal signed in to
    GitHub:

    ```sh
    gh api -X PUT repos/NivasGo/nivasgo/actions/oidc/customization/sub --input - <<< '{"use_default":false,"include_claim_keys":["repo","context","job_workflow_ref"]}'
    ```

    Check it with `gh api repos/NivasGo/nivasgo/actions/oidc/customization/sub`. The repository uses GitHub's immutable
    subjects, so the token's sub starts `repo:NivasGo@363367555/nivasgo@1478796944:` (owner and repo with their ids);
    the trust policies (`modules/deploy-role`, `infra/bootstrap/github-infra.yml`) expect exactly that. Without this step every deploy
    fails with "Not authorized to perform sts:AssumeRoleWithWebIdentity".

    Then, in repo Settings → Environments:
    - Environment **`qa`**:
      - Variables: `AWS_ROLE_ARN` = the `deploy_role_arn` output of `envs/qa`, and `AWS_REGION` = `ap-south-2`.
      - Deployment branches and tags: **only `main`**.
    - Environment **`prod`**:
      - Variables: the same, with the PROD role.
      - Required reviewer: **you**.
      - Deployment tags: **only `v*`**.

    These GitHub settings are a second layer; AWS enforces the workflow and branch or tag rule on its own.

11. **CloudFront flat-rate plan (optional):** CloudFront console → Pricing plans → subscribe the media
    distribution to the **Free** flat-rate plan. It covers our traffic with no overage charges.

## 2. First deploy (QA)

1. Merge anything to `main`, or re-run the latest "Deploy QA" workflow from the Actions tab. The workflow:
   - builds the arm64 images and pushes them to ECR, tagged with the commit;
   - runs `nivasgo-deploy <commit>` on the box through SSM;
   - checks `https://qa.nivasgo.com/api/health`.
2. On the first deploy the box creates the database, runs every migration and starts the stack. Caddy gets the
   HTTPS certificates by itself, which takes about a minute after DNS points at the box.
3. Open `https://qa.nivasgo.com` and `https://admin.qa.nivasgo.com`. Demo data on QA (never PROD): open a shell
   on the box (step 4 under "Day to day") and run
   `cd /opt/nivasgo/current && sudo IMAGE_TAG=$(basename "$(readlink -f .)") REGISTRY_PREFIX=<ECR registry>/ docker compose -p nivasgo -f docker-compose.yml -f compose.qa.yml --env-file /opt/nivasgo/.env --profile tools run --rm seed`.

## 3. Day to day

1. **Normal deploy to QA:** merge a PR into `main`. Nothing else.
2. **Deploy to PROD:** tag the commit that QA runs, e.g. `git tag v2026.12.1 <commit>` and
   `git push origin v2026.12.1`. Then approve the "Deploy PROD" run in GitHub. PROD gets the same images QA tested;
   nothing is rebuilt.
3. **Rollback:**
   - Automatic: a deploy that fails its health check puts the previous release back by itself.
   - By hand: Actions → "Rollback" → Run workflow. For QA choose "Use workflow from: main"; for PROD choose the
     release tag you are on (Tags → `v…`). Then pick `qa` or `prod` and paste the full commit id of the
     release to go back to.
   - The database is not rolled back. Migrations only add things, so an older release runs on a newer schema.
4. **Shell on a box:** EC2 console → the instance → Connect → Session Manager. There is no SSH.
   - Logs are in CloudWatch → Log groups → `/nivasgo/<env>/app`, one stream per container.
     Caddy's access log (JSON, the `caddy` stream) masks pay-link tokens (`/pay/[REDACTED]`, also in a Referer),
     drops cookies and auth headers, and cuts addresses to their network; `scripts/ci/deploy-stack.sh` fails if a
     token reaches any container's log.
5. **Photo backfill (once per environment, after the release with photo editor PR 5):** listing photos from
   before the editor get a private master, the automatic 4:3 crop and all three sizes; approved ones are
   re-published without a new review, and owners see "We fitted your photos" on Today. The worker already does
   5 photos a minute by itself; to do them all at once, open a shell on the box (step 4) and run
   `cd /opt/nivasgo/current && sudo IMAGE_TAG=$(basename "$(readlink -f .)") REGISTRY_PREFIX=<ECR registry>/ docker compose -p nivasgo -f docker-compose.yml -f compose.<env>.yml --env-file /opt/nivasgo/.env run --rm worker python -m jobs.photo_backfill`
   (`<env>` is `qa` or `prod`). It prints `{'before': N, 'published': …, 'done': …, 'after': 0}`. It is safe to
   stop and run again; a second run changes nothing. A count such as `source_missing` is photos it skipped (their
   file is gone): logged by code only, and they keep their old photo. Each photo changed writes a `photo.backfill`
   row to `audit_log` (system actor).

## 4. Restore the database

The backups are:

- a nightly dump (30 daily, 12 monthly);
- continuous WAL archiving, which can return to any minute in the last 7 days.

All are in `nivasgo-<env>-backups`.

1. Open a shell on the box and create an empty target database.
2. Run `restore.sh` (it ships with every release, in `/opt/nivasgo/current`):
   - From the last dump: `sudo /opt/nivasgo/current/restore.sh --latest --into postgresql://...`
   - To a moment (for example just before a mistake at 10:14 IST):
     `sudo /opt/nivasgo/current/restore.sh --at "2026-12-08 10:13:00+05:30" --into postgresql://...`
3. The restore never writes into the live database unless you point it there yourself. Check the target, then
   switch to it or copy back what you need.
4. Whole box lost (PROD): launch from the latest daily EBS snapshot, or re-apply Terraform and restore from S3.

## 5. Growing later

1. **Bigger box:** change `instance_type` in `envs/<env>` tfvars (e.g. PROD `t4g.large`) and apply. This means a
   stop/start, about 2 minutes of downtime. Raise the memory limits in `deploy/compose.prod.yml` to match.
2. **Postgres to RDS:**
   1. Create RDS PostgreSQL 16 with PostGIS in ap-south-2.
   2. Take the site down for a few minutes (or do it at night).
   3. `pg_dump` from the box and restore into RDS.
   4. Point the database URLs in SSM at RDS and remove the `postgres` and `backup` services through a compose
      override.
   5. Deploy. RDS takes over backups.
3. **More traffic:** put CloudFront (and AWS WAF, if needed) in front of the site, then split web and api onto
   separate boxes or ECS. ADR 0030's Fargate design is in git history (before commit 56d5540).

## What was proven before AWS existed

- The full stack ran locally from `deploy/` with MinIO, behind Caddy on `nivasgo.localhost`, and was walked as a
  tenant and as an owner. Screenshots: `docs/qa/2026-12-08-aws-ready/`.
- Backup and restore round trips (latest and point in time) passed locally and in CI.
- The arm64 images build. `terraform validate` passes for shared, qa and prod. The deploy workflows skip cleanly
  until `AWS_ROLE_ARN` is set.
- **Not yet proven:** anything that needs a real AWS account. That covers OIDC sign-in, ECR push, the SSM deploy,
  instance-role access to SSM/S3/SES, the CloudWatch agent and alarms, and real HTTPS certificates. The first QA
  deploy is that test; watch it in the Actions log.
