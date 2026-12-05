// SUPERSEDED (2026-12-04): production hosting is AWS ap-south-1 (docs/adr/0030-data-residency.md). Not maintained;
// the Railway-shaped compose stack stays for local and CI testing only.
// NivasGo on Railway, as code (Railway IaC; `railway.toml` is no longer read since 2026-12-01).
// Nothing is created by this file on its own: Srini applies it with the steps in docs/runbooks/railway-deploy.md
//   railway config plan → (review) → railway config apply
// Copied from BhojanGo's .railway/railway.ts and cut down to NivasGo's services (docs/PLAYBOOK.md rule 35).
// The stack this describes runs in CI every PR as the `ci-railway` job (infra/docker-compose.railway.yml).
//
// Environments:
//   staging     from main: simulated payments/SMS/WhatsApp allowed only where go-live-config.md says so
//   production  from main, promoted by hand; refuses dev secrets and simulated adapters at start-up
// The AWS Terraform (infra/terraform) stays as the scale-up path.
//
// Public: web, admin and api only, each behind Cloudflare (DNS proxied, WAF, origin secret header).
// Private: postgres, worker, clamav (reached on *.railway.internal).
//
// Every secret is preserve(): set once as a sealed variable in Railway, never in this file.
// Don't use ctx.randomString() for secrets: it's a hash of the environment name and a label, so anyone with this
// file could recompute it. Files live in Cloudflare R2, not Railway buckets (ADR 0014): R2's media bucket has a
// public CDN domain; Railway buckets cannot be public.
import {
  defineRailway,
  github,
  group,
  image,
  preserve,
  service,
  volume,
  type VariableValue,
} from "railway/iac";

type Env = Record<string, string | VariableValue>;

const REPO = "NivasGo/nivasgo";
const GIB = 1024 ** 3;

export default defineRailway((ctx, project) => {
  const prod = ctx.isEnvironment("production");
  const appEnv = prod ? "production" : "staging";
  const src = () => github(REPO, { branch: "main" });
  // Hard caps per service (CPU in vCPUs) so a runaway process can't run up the bill. Railway's spending limit is
  // per workspace, not per project. Sizes: docs/runbooks/railway-deploy.md "Monthly cost".
  const cap = (cpu: number, memoryGiB: number) => ({
    limitOverride: { containers: { cpu, memoryBytes: Math.round(memoryGiB * GIB) } },
  });

  // ── Data ───────────────────────────────────────────────────────────────
  // Postgres 16 with PostGIS: Railway's Postgres image plus the PostGIS package (infra/railway/postgis.Dockerfile),
  // no init script: the migrations create the extensions, roles and tables. Data on a volume.
  // Pin the volume's region: left out, a plan wants to move it (a destructive change). Singapore is the closest
  // Railway region to Hyderabad.
  const pgData = volume("postgres-data", {
    sizeMB: prod ? 10_240 : 2_048,
    region: "asia-southeast1-eqsg3a",
  });
  const postgres = service("postgres", {
    source: src(),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "infra/railway/postgis.Dockerfile",
      watchPatterns: ["infra/railway/postgis.Dockerfile"],
    },
    volumeMounts: { "/var/lib/postgresql/data": pgData },
    deploy: { ...cap(1, 1) },
    env: {
      POSTGRES_USER: "postgres", // the schema owner: migrations only (MIGRATION_DATABASE_URL)
      POSTGRES_DB: "nivasgo",
      POSTGRES_PASSWORD: preserve(), // sealed; openssl rand -hex 24
      PGDATA: "/var/lib/postgresql/data/pgdata",
    },
    tcp: [], // never public; reach it with `railway connect postgres --tunnel-only`
  });
  const PG_HOST = "postgres.railway.internal:5432/nivasgo";

  // ── Settings the API, worker and migrations share ──────────────────────
  // Values that differ per environment and aren't secret (domains, bucket names, provider choices) are
  // preserve() too, so this file holds no environment's addresses; the runbook lists each one.
  const apiEnv: Env = {
    APP_ENV: appEnv,
    // The API, worker and migrations each log in as their own Postgres user (docs/runbooks/database-roles.md).
    DATABASE_URL: preserve(), // sealed; postgresql://nivasgo_api_login:...@postgres.railway.internal:5432/nivasgo
    APP_SECRET: preserve(), // sealed; 64+ random chars
    JWT_KEYS: preserve(), // sealed; kid:secret, secret >= 32 chars
    TOTP_ENCRYPTION_KEY: preserve(), // sealed; 32 random bytes, base64
    // X-Forwarded-For is believed only from these (apps/api/app/auth.py: client_ip): Railway's edge and private
    // network, and Cloudflare's published ranges. The exact list is in the runbook (step 6).
    TRUSTED_PROXY_CIDRS: preserve(),
    WEB_BASE_URL: preserve(), // https://<web domain>
    // Cloudflare R2 through the S3 API (ADR 0014): two buckets, private and media (public via its CDN domain).
    S3_ENDPOINT_URL: preserve(), // https://<account id>.r2.cloudflarestorage.com
    S3_PUBLIC_ENDPOINT_URL: preserve(), // the same: browsers PUT to presigned URLs on it
    S3_REGION: "auto",
    S3_PRIVATE_BUCKET: preserve(),
    S3_MEDIA_BUCKET: preserve(),
    MEDIA_PUBLIC_BASE_URL: preserve(), // https://media.<domain>
    S3_AUTO_CREATE_BUCKET: "false",
    S3_ACCESS_KEY_ID: preserve(), // sealed; R2 API token, Object Read & Write on both buckets
    S3_SECRET_ACCESS_KEY: preserve(), // sealed
    MALWARE_SCANNER: "clamav",
    CLAMAV_HOST: "clamav.railway.internal",
    // Email through Amazon SES (ap-south-1). No IAM role on Railway: an IAM user allowed ses:SendRawEmail only.
    EMAIL_ADAPTER: "ses",
    SES_REGION: "ap-south-1",
    EMAIL_FROM: preserve(),
    AWS_ACCESS_KEY_ID: preserve(), // sealed
    AWS_SECRET_ACCESS_KEY: preserve(), // sealed
    // The rest of the providers (SMS, WhatsApp, push, payments, maps, Turnstile) and their keys: one preserve()
    // each, set per docs/runbooks/go-live-config.md. Listed here so a plan shows them.
    SMS_ADAPTER: preserve(),
    WHATSAPP_ADAPTER: preserve(),
    PUSH_ADAPTER: preserve(),
    PAYMENTS_PROVIDER: preserve(),
    MAPS_PROVIDER: preserve(),
    DLT_ENTITY_ID: preserve(),
    MSG91_AUTH_KEY: preserve(), // sealed
    MSG91_TEMPLATE_MAP: preserve(),
    WA_ACCESS_TOKEN: preserve(), // sealed
    WA_APP_SECRET: preserve(), // sealed
    WA_VERIFY_TOKEN: preserve(), // sealed
    WA_PHONE_NUMBER_ID: preserve(),
    RAZORPAY_KEY_ID: preserve(),
    RAZORPAY_KEY_SECRET: preserve(), // sealed
    RAZORPAY_WEBHOOK_SECRET: preserve(), // sealed
    TURNSTILE_SECRET_KEY: preserve(), // sealed
    MAPS_API_KEY: preserve(), // sealed
  };

  // ── API (public) ───────────────────────────────────────────────────────
  // Migrations run before each deploy goes live (pre-deploy, its own container on the private network) as the
  // schema owner, so a failed migration stops the release and the old version keeps serving. grants.sql is
  // re-applied after them (apps/api/app/migrate.py).
  // Python listens on 0.0.0.0, not `::`: Railway's health check and edge connect over IPv4 (BhojanGo, 2026-11-14).
  const api = service("api", {
    source: src(),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/api/Dockerfile",
      watchPatterns: ["apps/api/**"],
    },
    start:
      "uvicorn app.main:app --host 0.0.0.0 --port 8000 --proxy-headers --timeout-keep-alive 130",
    preDeploy: "python -m app.migrate",
    healthcheck: "/v1/health",
    healthcheckTimeout: 120,
    deploy: { ...cap(1, 1) },
    env: {
      ...apiEnv,
      PORT: "8000",
      // sealed; the same value as web/admin and the Cloudflare Transform Rule. Without X-Origin-Auth the API
      // answers 403 (apps/api/app/origin.py), so calling Railway's edge with the API's host name gets nowhere.
      ORIGIN_SHARED_SECRET: preserve(),
      MIGRATION_DATABASE_URL: `postgresql://postgres:\${{postgres.POSTGRES_PASSWORD}}@${PG_HOST}`,
    },
  });

  // ── Worker (private): outbox, upload scanning and the periodic jobs (apps/api/jobs/send_outbox.py) ─────
  const worker = service("worker", {
    source: src(),
    build: {
      builder: "DOCKERFILE",
      dockerfilePath: "apps/api/Dockerfile",
      watchPatterns: ["apps/api/**"],
    },
    start: "python -m jobs.send_outbox",
    deploy: { ...cap(0.5, 0.5) },
    env: {
      ...apiEnv,
      LOOP: "1",
      DATABASE_URL: preserve(), // sealed; nivasgo_worker_login (not the API's user)
    },
  });

  // The two daily backstops the ECS stack runs with EventBridge (infra/terraform/modules/app/ecs.tf). Railway cron
  // is UTC: 03:00 IST = 21:30 UTC, 10:00 IST = 04:30 UTC. Cron services must exit; these do.
  const job = (name: string, command: string, cronSchedule: string) =>
    service(name, {
      source: src(),
      build: {
        builder: "DOCKERFILE",
        dockerfilePath: "apps/api/Dockerfile",
        watchPatterns: ["apps/api/**"],
      },
      start: command,
      deploy: { cronSchedule, restartPolicyType: "NEVER", ...cap(0.5, 0.5) },
      env: { ...apiEnv, DATABASE_URL: preserve() }, // sealed; nivasgo_worker_login
    });
  const cleanup = job("job-cleanup", "python -m jobs.cleanup", "30 21 * * *");
  const vacancyPing = job("job-vacancy-ping", "python -m jobs.vacancy_ping", "30 4 * * *");

  // ── ClamAV (private): the worker scans every upload before it is used (app/scanning.py) ──────────────
  const clamav = service("clamav", {
    source: image("clamav/clamav-debian:1.5.5"),
    deploy: { ...cap(1, 3) }, // clamd holds its signatures in memory (~1.5 GB)
    env: { FRESHCLAM_CHECKS: "12" },
  });

  // ── Web and admin (Next.js standalone, public) ─────────────────────────
  // Every setting is read at runtime (no build args), so an image works in any environment.
  // ORIGIN_SHARED_SECRET: Cloudflare adds it as X-Origin-Auth; without it the proxy answers 403 (except /healthz),
  // so the *.up.railway.app address can't be used to get around Cloudflare. Required in staging and production.
  const next = (name: string, dir: string, port: number) =>
    service(name, {
      source: src(),
      build: {
        builder: "DOCKERFILE",
        dockerfilePath: `${dir}/Dockerfile`,
        watchPatterns: [`${dir}/**`, "packages/**", "pnpm-lock.yaml"],
      },
      healthcheck: "/healthz",
      healthcheckTimeout: 120,
      deploy: { ...cap(0.5, 0.5) },
      env: {
        APP_ENV: appEnv,
        PORT: String(port),
        HOSTNAME: "0.0.0.0",
        API_URL: "http://api.railway.internal:8000",
        SITE_URL: preserve(), // https://<this app's domain>
        WEB_BASE_URL: preserve(), // https://<web domain>
        S3_PUBLIC_ENDPOINT_URL: preserve(), // the CSP allows uploads to it
        MEDIA_PUBLIC_BASE_URL: preserve(),
        ORIGIN_SHARED_SECRET: preserve(), // sealed; the same value as the Cloudflare Transform Rule
        TRUSTED_PROXY_CIDRS: preserve(), // only with CLIENT_IP_SOURCE=forwarded; unused behind Cloudflare
      },
    });
  const web = next("web", "apps/web", 3100);
  const admin = next("admin", "apps/admin", 3101);

  return project("nivasgo", {
    environments: ["staging", "production"],
    resources: [
      group("Data", [postgres, pgData]),
      group("Backend", [api, worker, cleanup, vacancyPing, clamav]),
      group("Frontends", [web, admin]),
    ],
  });
});
