# Deploy and smoke test

Order for every staging or production deploy (ECS, `infra/terraform`):

1. **Build and push** the images to ECR with an immutable tag (the git SHA).
2. **Migrate:** run the one-off `migrate` task (schema owner, `MIGRATION_DATABASE_URL`). It applies new
   migrations and re-applies `db/grants.sql`. If it fails, stop: the old version keeps running.
3. **Templates:** run `python -m scripts.sync_templates` (same image, API task definition).
4. **Deploy** api, worker, web and admin with the new tag (ECS rolling deploy; health checks gate it).
5. **Smoke test** (below). If it fails, roll back to the previous task definition revision, then find
   out why. Migrations are additive, so the previous version runs on the new schema.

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
