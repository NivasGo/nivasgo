# deploy/

Everything one NivasGo server runs (docs/adr/0033). The same Compose stack runs on the QA and PROD EC2 boxes and,
with `compose.local.yml`, on a developer machine. The runbook for Srini is `docs/deploy/README.md`.

| File                                 | What                                                                                                   |
| ------------------------------------ | ------------------------------------------------------------------------------------------------------ |
| `docker-compose.yml`                 | The stack: caddy, web, admin, api, worker, postgres (+ migrate, db-roles, db-setup, seed steps)        |
| `compose.local.yml`                  | Local defaults: MinIO, Mailpit, throwaway secrets, Caddy on `nivasgo.localhost`                        |
| `compose.qa.yml`, `compose.prod.yml` | CloudWatch logs (awslogs), memory limits, `MALWARE_SCANNER=guardduty`; QA: noindex; PROD: www redirect |
| `Caddyfile`, `caddy/`                | Routing, headers, TLS; per-environment extras                                                          |
| `.env.example`                       | Every runtime variable, with a comment and which are secrets (one SSM parameter each)                  |
| `postgres.Dockerfile`                | Postgres 16 + PostGIS for amd64 and arm64                                                              |
| `Dockerfile`                         | The `nivasgo/deploy` image: this folder, pulled by the box to get a release's scripts                  |

## Run it locally

From the repo root (ports 80 and 443 must be free):

```sh
docker compose -f deploy/docker-compose.yml -f deploy/compose.local.yml up --build -d --wait postgres
docker compose -f deploy/docker-compose.yml -f deploy/compose.local.yml run --rm db-setup   # once per new volume
docker compose -f deploy/docker-compose.yml -f deploy/compose.local.yml up --build -d --wait
docker compose -f deploy/docker-compose.yml -f deploy/compose.local.yml run --rm seed       # demo data
```

Open https://nivasgo.localhost (accept the local certificate once). Add `APP_ENV=staging` in front for the QA rules
(login roles checked, TOTP off). Mail and SMS land in Mailpit at http://localhost:8325. `bash scripts/ci/deploy-stack.sh`
does the build-and-check run CI does; `pnpm dev` and `pnpm local:up` are unchanged.

## Routing

`/api/health`, `/api/ready`, `/api/v1/*` and `/api/webhooks/*` go to the API with the `/api` prefix removed (the API
serves `/v1/...`); everything else goes to the web app, which keeps its own `/api/places` and `/api/localities`.
`admin.<domain>` is the admin console. Mobile base URL: `https://<domain>/api`.

## Memory

Every long-running service has a `mem_limit`, and the limits of one box add up to at most 80 % of its RAM **without
counting swap** (the 2 GB swap file from `bootstrap.sh` is only a safety net). There is no ClamAV container: malware
scanning is GuardDuty Malware Protection for S3 (ADR 0033), and the worker only reads the verdict tag.

| Service  | PROD limit (t4g.medium) | QA limit (t4g.small)    | Measured peak                                                 |
| -------- | ----------------------- | ----------------------- | ------------------------------------------------------------- |
| postgres | 1024 MiB                | 384 MiB                 | 166 MiB (grows toward shared_buffers: PROD 384 MB, QA 128 MB) |
| api      | 640 MiB                 | 384 MiB                 | 277 MiB; 355 MiB with page cache, three 12-MP photo uploads   |
| worker   | 256 MiB                 | 160 MiB                 | 76 MiB                                                        |
| web      | 640 MiB                 | 416 MiB                 | 419 MiB with no limit; 175 MiB under the QA limit             |
| admin    | 256 MiB                 | 128 MiB                 | 62 MiB; 101 MiB with page cache                               |
| caddy    | 96 MiB                  | 64 MiB                  | 30 MiB; 46 MiB with page cache                                |
| backup   | 256 MiB                 | 96 MiB                  | 9 MiB idle; 74 MiB during pg_dump + WAL-G base backup         |
| **Sum**  | **3,168 MiB** (≤ 3,276) | **1,632 MiB** (≤ 1,638) |                                                               |

How it was measured (2026-12-08, this folder's stack with `compose.local.yml`, `APP_ENV=staging`, seeded demo
data, Docker Desktop amd64): `docker stats` sampled every ~2 s and each container's cgroup `memory.peak` (which
includes page cache) while four, then six, parallel clients walked the home page, search (Hyderabad, Vijayawada,
filters and sort) and all 32 listing pages from the sitemap, three owner listing-photo uploads of a 12-megapixel
JPEG (4000×3000, 8.6 MB) went through the real upload path (EXIF strip, resize to 1600 px, WebP, two smaller
widths: 0.6 s each), and one backup ran. Then the same walk ran again with the QA limits applied: no container was
OOM-killed or restarted, and every photo came out processed and scanned clean. Photo resizing happens in the
**api** container at upload completion, not in the worker. MinIO and Mailpit are local stand-ins and do not run
on the boxes. Re-measure when adding a service or a heavy feature, and keep the sums under 80 %.
