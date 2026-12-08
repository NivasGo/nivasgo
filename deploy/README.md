# deploy/

Everything one NivasGo server runs (docs/adr/0033). The same Compose stack runs on the QA and PROD EC2 boxes and,
with `compose.local.yml`, on a developer machine. The runbook for Srini is `docs/deploy/README.md`.

| File                                 | What                                                                                            |
| ------------------------------------ | ----------------------------------------------------------------------------------------------- |
| `docker-compose.yml`                 | The stack: caddy, web, admin, api, worker, postgres (+ migrate, db-roles, db-setup, seed steps) |
| `compose.local.yml`                  | Local defaults: MinIO, Mailpit, throwaway secrets, Caddy on `nivasgo.localhost`                 |
| `compose.qa.yml`, `compose.prod.yml` | CloudWatch logs (awslogs), memory limits; QA: noindex; PROD: ClamAV, www redirect               |
| `Caddyfile`, `caddy/`                | Routing, headers, TLS; per-environment extras                                                   |
| `.env.example`                       | Every runtime variable, with a comment and which are secrets (one SSM parameter each)           |
| `postgres.Dockerfile`                | Postgres 16 + PostGIS for amd64 and arm64                                                       |
| `Dockerfile`                         | The `nivasgo/deploy` image: this folder, pulled by the box to get a release's scripts           |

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
