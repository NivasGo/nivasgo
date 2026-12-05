# Deploying to Railway (prepared, not applied)

> **Superseded by the India hosting ADR ([0030](../adr/0030-data-residency.md)), 2026-12-04.** NivasGo runs on
> AWS in ap-south-1 (`infra/terraform`); Railway and R2 are not used for staging or production. Kept for
> history. `infra/docker-compose.railway.yml` and the CI job "Railway-shaped stack" stay, for **local and CI
> testing only** (`docs/runbooks/local-verify.md`). `.railway/railway.ts` is not maintained.

Status, 2026-12-04: everything in the repo is ready and **nothing exists on Railway yet**. The steps marked
**[Srini]** need your accounts (Railway, Cloudflare, R2, AWS SES) or your card; Claude can do the rest once
those exist. The AWS stack in `infra/terraform` stays the scale-up path.

What's in the repo:

| File                                         | What it is                                                                                                           |
| -------------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| `.railway/railway.ts`                        | The whole project as code (Railway IaC). `railway.toml` is no longer read (since 2026-12-01).                        |
| `.railway/package.json`                      | The IaC SDK (`railway` 3.17.0). Not part of the pnpm workspace: `cd .railway && npm ci`.                             |
| `infra/railway/postgis.Dockerfile`           | Railway's Postgres 16 image plus PostGIS. No init script: the migrations create everything.                          |
| `infra/docker-compose.railway.yml`           | The same stack on one machine (`pnpm local:up`, docs/runbooks/local-verify.md).                                      |
| CI job **Railway-shaped stack (ci-railway)** | Every PR: builds that stack, runs migrations as their own step, turns the origin check on, runs `scripts/smoke.mjs`. |

## The services

| Service            | Public | What it runs                                                                                                            |
| ------------------ | ------ | ----------------------------------------------------------------------------------------------------------------------- |
| `web`              | yes    | `apps/web/Dockerfile` (Next standalone, :3100). Health check `/healthz`.                                                |
| `admin`            | yes    | `apps/admin/Dockerfile` (:3101). Health check `/healthz`.                                                               |
| `api`              | yes    | `apps/api/Dockerfile` (:8000). **Pre-deploy: `python -m app.migrate`** as the schema owner.                             |
| `worker`           | no     | `python -m jobs.send_outbox` (outbox, upload scanning, periodic jobs).                                                  |
| `job-cleanup`      | no     | Cron 21:30 UTC (03:00 IST): `python -m jobs.cleanup`, then exits.                                                       |
| `job-vacancy-ping` | no     | Cron 04:30 UTC (10:00 IST): `python -m jobs.vacancy_ping`, then exits.                                                  |
| `clamav`           | no     | `clamav/clamav-debian:1.5.5`; the worker scans every upload before it is used.                                          |
| `postgres`         | no     | `infra/railway/postgis.Dockerfile` on a volume (Singapore). No TCP proxy: use `railway connect postgres --tunnel-only`. |

Files are in **Cloudflare R2**, not Railway buckets (ADR 0014): R2's media bucket gets a public CDN domain;
Railway buckets can't be public, and R2 has no egress fees.

Every secret and every per-environment address in `railway.ts` is `preserve()`: you set it once in Railway
as a (sealed) variable, and `railway config apply` never touches it. No value is in the repo.

## First deploy, in order

1. **[Srini] Accounts.** Railway Pro (card; set a workspace spending limit, e.g. US$60), the Cloudflare
   zone for the domain (Free plan is enough to start), R2 enabled on that Cloudflare account, and in AWS
   an IAM user for SES allowed `ses:SendRawEmail` only, in ap-south-1 (the domain verified there). Tell
   Claude when each exists; never paste keys into chat or the repo.
2. **[Srini] CLI login.** Install the Railway CLI 5.42.1 or newer, `railway login`, then from the repo root
   `railway init` (project `nivasgo`) and `railway environment new staging`.
3. **Plan and apply** (staging first): `cd .railway && npm ci && cd .. && railway config plan`. Read the
   plan: 8 services, 1 volume, 3 groups. Then `railway config apply`. The services start failing until
   step 4 is done; that's expected.
4. **Variables** (Railway → each service → Variables; mark every secret **Sealed**). The names and what goes
   in each are in `docs/runbooks/go-live-config.md`; the Railway-only ones:
   - `postgres`: `POSTGRES_PASSWORD` (`openssl rand -hex 24`).
   - `api`, `worker`, jobs: `APP_SECRET`, `JWT_KEYS`, `TOTP_ENCRYPTION_KEY` (docs/runbooks/secrets-and-keys.md),
     the R2 values (step 5), SES (`EMAIL_FROM`, `AWS_ACCESS_KEY_ID`, `AWS_SECRET_ACCESS_KEY`), the provider
     choices and their keys. Staging may use the simulated adapters; production refuses them at start-up.
   - `web`, `admin`: `SITE_URL`, `WEB_BASE_URL`, `S3_PUBLIC_ENDPOINT_URL`, `MEDIA_PUBLIC_BASE_URL`,
     `ORIGIN_SHARED_SECRET` (step 7; the same value on `api` too).
5. **[Srini] R2.** Two buckets per environment, `nivasgo-<env>-private` and `nivasgo-<env>-media`; an API
   token with Object Read & Write on both (→ `S3_ACCESS_KEY_ID`/`S3_SECRET_ACCESS_KEY`); a custom domain
   `media.<domain>` on the media bucket only (→ `MEDIA_PUBLIC_BASE_URL`); the CORS rule on the private
   bucket for browser PUTs from the web and admin domains (ADR 0014). `S3_ENDPOINT_URL` and
   `S3_PUBLIC_ENDPOINT_URL` are both `https://<account id>.r2.cloudflarestorage.com`.
6. **Database users.** The API's first deploy runs the migrations (pre-deploy, as `postgres`), which create
   the group roles; the API itself then fails its health check because its own user doesn't exist yet.
   Create the three login users with `railway connect postgres --tunnel-only` and the SQL in
   `docs/runbooks/database-roles.md`, put their URLs (`@postgres.railway.internal:5432/nivasgo`) in
   `DATABASE_URL` of `api` (nivasgo_api_login) and of `worker` and both jobs (nivasgo_worker_login), and
   redeploy. The API refuses to start as a superuser in staging and production.
   Then `TRUSTED_PROXY_CIDRS` on `api`: Railway's edge and private network `100.64.0.0/10,fd12::/16`, plus
   every range on https://www.cloudflare.com/ips/ (IPv4 and IPv6). Check it after step 8: sign in once
   through the website and once from the app; the security events must show your own IP, not 100.64.x.x
   or a Cloudflare address.
7. **[Srini] Cloudflare in front.**
   - DNS: in Railway add the custom domains (`<domain>` → web, `admin.<domain>` → admin,
     `api.<domain>` → api); in Cloudflare add the CNAMEs Railway shows, **proxied (orange cloud)**. SSL/TLS
     mode **Full (strict)**; "Always use HTTPS" on; minimum TLS 1.2.
   - The origin secret header: the Transform Rule in `docs/runbooks/go-live-config.md` ("Cloudflare origin
     header"), the same value as `ORIGIN_SHARED_SECRET` on web, admin and api. From then on all three answer
     403 to anything that didn't come through Cloudflare, including their own `*.up.railway.app` addresses
     and Railway's edge called with our host names (health checks excepted).
   - WAF: the Cloudflare Free Managed Ruleset on; a rate-limiting rule on `/v1/auth/*` (e.g. 20 requests per
     10 s per IP, block 60 s); Bot Fight Mode on for web only (the app calls the API directly).
   - Then remove the generated `*.up.railway.app` domain from `api` in Railway (web and admin already
     refuse requests without the header).
8. **Check it.** `API_URL=https://api.<domain> WEB_URL=https://<domain> ADMIN_URL=https://admin.<domain>
SMOKE_ENV=staging node scripts/smoke.mjs` must pass; `curl -s -o /dev/null -w '%{http_code}'
https://<web>.up.railway.app/login` must say 403. Then the checklist in `docs/runbooks/deploy-and-smoke.md`.
9. **Production**: `railway environment new production`, then steps 3–8 with production values, and the
   launch checklist at the end of `go-live-config.md`. No demo data: the seed refuses production.

Deploys after that: every push to `main` builds the services whose `watchPatterns` changed; the API's
pre-deploy runs new migrations first, and a failed migration stops the release while the old version keeps
serving.

## Monthly cost (estimate, US$, staging + production)

Railway bills what each service uses, per minute: about **$20 per vCPU-month, $10 per GB-month of memory,
$0.15 per GB-month of volume, $0.05 per GB of egress** (check https://railway.com/pricing before
committing). The Pro plan is $20/month and includes $20 of usage. The caps in `railway.ts` are maximums, not
what you pay; these are typical use for a pilot (a few hundred owners, a few thousand tenants):

| Service                       | Typical use                 | Production | Staging   |
| ----------------------------- | --------------------------- | ---------- | --------- |
| api                           | 0.15 vCPU, 0.4 GB           | $7         | $3        |
| worker                        | 0.05 vCPU, 0.25 GB          | $3.5       | $2        |
| job-cleanup, job-vacancy-ping | minutes a day               | < $0.5     | < $0.5    |
| clamav                        | 0.05 vCPU, 1.5 GB           | $16        | $16       |
| web                           | 0.1 vCPU, 0.3 GB            | $5         | $2        |
| admin                         | 0.05 vCPU, 0.2 GB           | $3         | $1        |
| postgres + volume             | 0.1 vCPU, 0.5 GB, 10 / 2 GB | $8.5       | $4        |
| egress                        | ~20 GB (photos are on R2)   | $1         | < $0.5    |
| **Railway total**             |                             | **≈ $45**  | **≈ $29** |

Less the $20 included: about **$55 a month on Railway** for both environments. ClamAV is the biggest line
(its signatures live in memory); staging could share production's by pointing `CLAMAV_HOST` at it only if
both are in one project, which they aren't, so leave it unless cost matters.

Outside Railway: Cloudflare Free plan $0; R2 free up to 10 GB stored and 1 M writes a month, then
$0.015/GB-month, no egress fees; SES $0.10 per 1,000 emails. Messages (SMS/WhatsApp) and the payment gateway
are priced per use, as in `go-live-config.md`.

## Not done yet (needs a decision or Srini's accounts)

- Backups: Railway's volume backups (daily and weekly) must be switched on per environment in the volume's
  settings **[Srini]**; the logical backup and restore drill (docs/runbooks/backup-and-restore.md) still
  target the AWS layout and need an R2 bucket of their own on Railway.
- An ADR for moving from AWS ECS to Railway, when Srini decides to deploy there.
