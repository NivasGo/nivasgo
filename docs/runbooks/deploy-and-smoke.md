# Deploy and smoke test

Order for every staging or production deploy (ECS, `infra/terraform`):

1. **Build and push** the images to ECR with an immutable tag (the git SHA).
2. **Migrate:** run the one-off `migrate` task (schema owner, `MIGRATION_DATABASE_URL`). It applies new
   migrations and re-applies `db/grants.sql`. If it fails, stop: the old version keeps running.
3. **Templates:** run `python -m scripts.sync_templates` (same image, API task definition).
4. **Deploy** api, worker, web and admin with the new tag (ECS rolling deploy; health checks gate it).
5. **Smoke test** (below). If it fails, roll back to the previous task definition revision, then find
   out why. Migrations are additive, so the previous version runs on the new schema.

## Images

Three images, each tagged with the git SHA (immutable ECR tags) and built **once**: the image tested on
staging is the one promoted to production. Nothing environment-specific is baked in.

| Image   | Dockerfile              | Build context | Runs as               | Port |
| ------- | ----------------------- | ------------- | --------------------- | ---- |
| `api`   | `apps/api/Dockerfile`   | `apps/api`    | `app`                 | 8000 |
| `web`   | `apps/web/Dockerfile`   | repo root     | `node` (uid/gid 1000) | 3100 |
| `admin` | `apps/admin/Dockerfile` | repo root     | `node` (uid/gid 1000) | 3101 |

AWS tasks run on ARM64 (Graviton, `cpu_architecture`, ADR 0030), so build `linux/arm64` images. Build on
an arm64 machine or runner (GitHub's `ubuntu-24.04-arm`, as the CI job "Docker images arm64" does), or
with buildx and QEMU (slow). For an `X86_64` environment use `--platform linux/amd64`.

```bash
SHA=$(git rev-parse --short=12 HEAD)
docker buildx build --platform linux/arm64 -f apps/web/Dockerfile   -t <ecr>/nivasgo-web:$SHA --push .
docker buildx build --platform linux/arm64 -f apps/admin/Dockerfile -t <ecr>/nivasgo-admin:$SHA --push .
docker buildx build --platform linux/arm64 -t <ecr>/nivasgo-api:$SHA --push apps/api
```

The web and admin images are multi-stage: Node 24 (exact tag in the Dockerfile) with pnpm 12.25.1 installs
only that app's workspace closure (`pnpm install --frozen-lockfile --filter @nivasgo/<app>...`, pnpm store
in a BuildKit cache mount) and runs `next build` with `output: "standalone"`; the final stage holds just
the standalone server, `.next/static` and `public`, owned by root, and starts `node apps/<app>/server.js`
with `HOSTNAME=0.0.0.0`, `PORT`, `NODE_ENV=production`. Next keeps its caches in memory
(`experimental.isrFlushToDisk = false`), so the containers run with a **read-only root filesystem**; ECS
mounts a task-local `/tmp`. `.dockerignore` keeps `.env` files, `node_modules`, `.next`, `.git`, the API,
mobile app and e2e tests out of the build context. CI (`images` job in `.github/workflows/ci.yml`) builds
both on every PR without pushing (GitHub Actions layer cache); Dependabot bumps the Node base image.

**Build time vs runtime.** The web/admin images take **no build args and no build-time variables**: the code
has no `NEXT_PUBLIC_*` variables (those are inlined into the bundles at build time, which would tie an image
to one environment). Every setting is read by the server per request, and pages that use them render
dynamically (`robots.txt` and `sitemap.xml` are `force-dynamic`). Values the browser needs (the map vendor
and its browser key) are passed from the server to the page as props. Runtime variables (Terraform injects
them from SSM, `infra/terraform/modules/app/config.tf`; meanings in `docs/runbooks/go-live-config.md`):

| Variable                                                                           | web | admin | Set by                                |
| ---------------------------------------------------------------------------------- | --- | ----- | ------------------------------------- |
| `API_URL`                                                                          | yes | yes   | Terraform (private DNS of the API)    |
| `SITE_URL`                                                                         | yes | yes   | Terraform (the app's own https URL)   |
| `APP_ENV` (`production` allows indexing in robots.txt)                             | yes | yes   | Terraform                             |
| `WEB_BASE_URL` (links to public listings)                                          | yes | yes   | Terraform (used by admin)             |
| `S3_PUBLIC_ENDPOINT_URL`, `MEDIA_PUBLIC_BASE_URL` (CSP)                            | yes | yes   | Terraform (storage module)            |
| `MAPS_PROVIDER`, `MAPS_BROWSER_KEY`                                                | yes | no    | `web_settings` in the env's tfvars    |
| `ANDROID_CERT_SHA256`, `APPLE_TEAM_ID`                                             | yes | no    | `web_settings`                        |
| `TERMS_VERSION`, `PRIVACY_NOTICE_VERSION`, `LEGAL_REVIEWED`, `GRIEVANCE_OFFICER_*` | yes | no    | `web_settings`                        |
| `COOKIE_SECURE`                                                                    | yes | yes   | leave unset in staging and production |
| `OTEL_EXPORTER_OTLP_ENDPOINT`                                                      | yes | yes   | Terraform, when telemetry is on       |

Fixed in the image: `NODE_ENV=production`, `HOSTNAME=0.0.0.0`, `PORT` (3100/3101), `NEXT_TELEMETRY_DISABLED=1`.
No secret is needed by, or present in, the web/admin images.

Try an image locally the way ECS runs it (read-only, non-root):

```bash
docker run --rm --read-only --tmpfs /tmp -p 3200:3100 \
  -e API_URL=http://host.docker.internal:8000 -e SITE_URL=http://localhost:3200 nivasgo-web:test
```

## Smoke test

`scripts/smoke.mjs` is read-only: it never logs in, writes or sends a message. It checks:

- `/v1/health`: up, database ok, and the expected version;
- public search and a listing page: no personal data, address or coordinates;
- protected endpoints refuse anonymous callers with problem+json, and unknown paths show no stack trace;
- web and admin: strict CSP with a nonce, HSTS, no framing, Permissions-Policy, no `X-Powered-By`, admin
  not indexable;
- robots.txt (staging: nothing indexed; production: private areas excluded);
- http redirects to https.

Run it from GitHub: Actions, **Post-deploy smoke test**, Run workflow, choose the environment (the URLs are
variables of the GitHub environment: `API_URL`, `WEB_URL`, `ADMIN_URL`). A deploy workflow calls it the same
way (`workflow_call`). Locally:

```bash
API_URL=http://localhost:8000 WEB_URL=http://localhost:3100 ADMIN_URL=http://127.0.0.1:3101 \
  SMOKE_ENV=staging node scripts/smoke.mjs
```

Last local run (2026-12-02, `pnpm dev` API + built web/admin): 9 passed, 0 failed.
