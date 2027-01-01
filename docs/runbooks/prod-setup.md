# PROD setup (nivasgo.com)

Approved by Srini on 2027-01-01: PROD on one t4g.small box like QA, 30 GB gp3, fixed ("standard") CPU credits, logs
kept 180 days (CERT-In), 7 daily snapshots. QA is switched off between test rounds so all of NivasGo stays near
the $20 a month cap. Claude prepares and plans; **Srini runs every step that changes PROD** (ADR 0033).

## What PROD reuses from QA

- The Route 53 zone, ECR images, GitHub OIDC provider and budgets (envs/shared). PROD never builds images: a `v*`
  tag re-tags the images main already built (deploy-prod.yml).
- The same modules (environment, server, storage, cdn, ses, monitoring, deploy-role), compose files, Caddy,
  backups, the deploy and rollback scripts, the alarms.
- The nivasgo-app Firebase project (FCM key copied from QA) and the Google Maps keys (copied from QA).

## What is new

- envs/prod: VPC 10.41.0.0/16, the box, `nivasgo-prod-{media,docs,backups}` buckets (docs with Object Lock, 29
  days), media CDN `media.nivasgo.com` (certificate in us-east-1), SES identity nivasgo.com (DKIM, MAIL FROM
  `mail.nivasgo.com`, DMARC), DNS for `nivasgo.com`, `www.nivasgo.com`, `admin.nivasgo.com` (Caddy gets their
  certificates from Let's Encrypt on first start) and `nivasgo.in` / `www.nivasgo.in` (301 to nivasgo.com), the
  deploy role `nivasgo-prod-github-deploy`, alarms, daily snapshots.
- The PROD settings (non-secret): `ssm_settings` in `infra/terraform/envs/prod/variables.tf`. Online payment is
  OFF (`PAYMENTS_PROVIDER = none`) until Razorpay Route is approved; tenants pay the owner by UPI or cash. App
  Links list only the Play app-signing key (`ANDROID_CERT_SHA256`).
- Secrets: generated into `/nivasgo/prod/*` by infra.yml (`apply-prod` runs `prod-secrets` at the end); nothing is
  printed. No live Razorpay keys.
- Role `nivasgo-github-prod-infra` (infra/bootstrap/github-infra.yml) and the GitHub environment `prod-infra`: only
  infra.yml on main can use it, and every run waits for Srini's approval.

## Steps

1. **Update the bootstrap StackSet (Srini, once, about 5 minutes).** Management account > CloudFormation >
   StackSets > `nivasgo-github-infra` > Actions > Edit StackSet details > Replace current template > upload
   `infra/bootstrap/github-infra.yml` from main > keep the parameters > Submit. It adds the role
   `nivasgo-github-prod-infra`; nothing else changes.
2. **Plan (Claude, read-only).** `gh workflow run infra.yml -f task=plan-prod`. The job summary shows the
   resources to create and the monthly cost (AWS Price List API).
3. **Turnstile for PROD (Srini, Cloudflare, free).** Cloudflare > Turnstile > Add widget "NivasGo" with hostnames
   `nivasgo.com` and `admin.nivasgo.com`, mode Managed. Put the two values in GitHub > Settings > Environments >
   `prod-infra` > secrets `TURNSTILE_SITE_KEY` and `TURNSTILE_SECRET_KEY`. PROD refuses Cloudflare's test keys.
4. **Apply (Srini).** Actions > Infra (AWS) > Run workflow > task `apply-prod` > Run, then **Review deployments >
   prod-infra > Approve**. About 15 minutes. It applies envs/prod and then fills the secrets; the last lines list
   anything still `CHANGE_ME` (MSG91, WhatsApp, Razorpay, Cashfree, Gupshup stay unset on purpose).
5. **Confirm the alarm e-mail** AWS sends to the NivasGo alerts inbox (one click).
6. **First deploy (Srini).** Tag the main commit to release: `git tag v1.0.0 <commit> && git push origin v1.0.0`
   (or GitHub > Releases > Draft a new release). deploy-prod.yml re-tags the images, deploys with SSM and checks
   `https://nivasgo.com/api/health`. The `prod` environment already has `AWS_ROLE_ARN`; it asks for approval.
7. **After PROD is up (Claude).** Check nivasgo.com, admin.nivasgo.com, media.nivasgo.com and the nivasgo.in
   redirect; `/.well-known/assetlinks.json` lists only the Play key; SES DKIM verified (`status` task); submit the
   SES production access request (docs/runbooks/ses-production-request.md) once Srini has read it.

## QA on and off

- `gh workflow run infra.yml -f task=qa-stop`: stops the QA box (disk, data and address kept). While it is off,
  deploy-qa builds and pushes images but skips the deploy with a notice, and the daily qa-health skips QA.
- `gh workflow run infra.yml -f task=qa-start`: starts it and waits for `https://qa.nivasgo.com/api/health`. Then
  re-run the latest deploy-qa if main moved while QA was off.

## Cost (USD a month, before 18% GST)

The real numbers come from `plan-prod` (job summary). Fixed parts: PROD box, disk, address, snapshots; shared
(Route 53, ECR, alarms) about 3.30; QA while off about 5.50 (its 20 GB disk and its address), plus about 0.02 an hour
while it runs. See docs/deploy/README.md "Expected cost".

## Not in this setup (later, each needs Srini)

SES production access (request drafted), MSG91 DLT templates (docs/runbooks/dlt-templates.md), WhatsApp Cloud
API, Razorpay live keys and Route approval (then `PAYMENTS_PROVIDER = razorpay`), the lawyer's sign-off (then
`LEGAL_REVIEWED=true`), the Play production release.
