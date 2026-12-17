# NivasGo API (apps/api)

The only backend for NivasGo: FastAPI + Postgres 16/PostGIS, plain SQL through psycopg 3, no ORM.
The database enforces the business rules (constraints, views, triggers); see [docs/adr](../../docs/adr/README.md).

It produces **live, trustworthy availability** and a **Safe Stay compliance badge** as by-products of
the owner's daily work: move-ins, rent and the police register.

## What's in it

| Area | What it does |
|---|---|
| Inventory | Property → room → bed. Beds are created from the room's sharing count. Property location is a PostGIS point. |
| Stays | Move-in and move-out with consent capture, masked ID only, and the girls/boys policy enforced. |
| Availability | **Derived from stays, never typed.** Freshness comes from stay activity or owner confirmation. |
| Money | Append-only ledger (DB trigger). Prorated monthly billing, idempotent UPI payments, reversals, pending rent. |
| Deposits | Move-out must settle the deposit exactly: deductions (each with a reason) + refund = deposit held. |
| Compliance | Required documents as data (`tg-v1` rules), expiry tracking, platform-verified documents, CCTV checks. |
| Safe Stay badge | A database view with **explicit reasons**, e.g. `fire_noc:expired`, `cctv:2_not_working`. |
| Police register | CSV export of current residents. Owner/warden only; every export is audit-logged. |
| Public search | No auth, **no personal data, no street address, no coordinates**. Only fresh listings with available beds. |
| Login | Phone OTP, 15-min JWT + rotating refresh tokens, role grants, TOTP for platform/authority roles (ADR 0013). |
| Files | Presigned uploads to S3 ap-south-1 (MinIO locally); photos EXIF/GPS-stripped to WebP, moderated, served from the media bucket; private files audited (ADR 0014). |
| Notifications | One outbox, template registry, SMS (DLT) / WhatsApp / SES / push adapters, quiet hours (ADR 0015). |
| WhatsApp | Signed, idempotent webhook. Commands in Telugu, English and Tenglish. Replies go through the notification outbox. |
| Jobs | Weekly availability-confirmation ping (template message) and the outbox sender (`worker`). |

All routes are under `/v1` except `/webhooks/whatsapp` (its URL is registered with Meta).
OpenAPI: http://localhost:8000/docs. The spec is committed as `openapi.json`; the TypeScript
client in `packages/api-client` is generated from it (`pnpm gen:api`).

## Run it

From the repo root, `pnpm dev` starts Postgres, the API, the worker, Mailpit and MinIO in Docker,
runs migrations and seeds demo data. Python runs only inside Docker; you do not need it on the host.

```powershell
pnpm dev                       # API on http://localhost:8000
pnpm --filter @nivasgo/api seed:reset     # wipe and re-seed demo data
docker compose -f infra/docker-compose.yml exec api python -m scripts.bootstrap `
  --operator "Sri Sai Hostels" --owner "Ramesh" --phone +919000443210 --email ramesh@example.com
# they log in with that email + password ("Forgot password?" sets the first one; docs/adr/0036)
```

## Test it

```powershell
pnpm --filter @nivasgo/api test     # pytest in the api container, against real Postgres+PostGIS and MinIO
pnpm --filter @nivasgo/api lint     # ruff
```

Tests run against a **real Postgres**, because the constraints, views and triggers *are* the business
rules. The test database (`nivasgo_test`) is dropped and recreated on each run.

## Layout

```
app/
  main.py            FastAPI app, /v1 router, health, DB-constraint → HTTP error mapping
  db.py, auth.py     pool, per-request transaction, bearer auth, roles, operator scoping, audit
  storage.py         S3 API client: private + media buckets, presigned URLs
  uploads.py         upload rules per purpose, complete/approve/reject, private file access
  retention.py       ID image deletion, resident register anonymisation
  security/          OTP, tokens/sessions, TOTP, rate limits
  notifications/     outbox service, adapters, template catalog, SNS verification
  errors.py          problem+json error codes · pagination.py  cursor pagination
  photos.py          photo pipeline: strip metadata, orient, resize, store, record
  routers/           properties, stays, ledger, compliance (+ register export), public, whatsapp
  whatsapp/          parser (te/en), replies (copy), outbox (+ Cloud API sender)
db/migrations/       001 core · 002 ledger · 003 compliance · 004 messaging · 005 move-in/out
                     006 PostGIS location · 007 photos · 008 identity · 009 notifications · 010 uploads
jobs/                vacancy_ping.py · send_outbox.py
scripts/             bootstrap.py (onboard) · seed.py (demo data) · export_openapi.py
                     sync_templates.py (deploy) · notify_test.py (send a test email)
tests/               pytest
```

## Roles

| Role | Can do |
|---|---|
| owner | everything for their operator; billing runs; ledger reversals; compliance uploads |
| warden | move-in/out, payments, CCTV checks, register export, availability confirmation |
| staff | bed map (first names only) and compliance status. **No personal data.** |
| platform_admin | verifies compliance documents (owners cannot self-verify), moderates photos, grants roles (TOTP) |
| tenant, support, finance, moderator, authority_user | see CLAUDE.md and docs/adr/0013 |

## Before go-live (not done yet)

- [ ] Confirm the **Form A column order** with the local police station (Cyberabad / Hyderabad / Rachakonda).
- [ ] Have a lawyer review the privacy notice and consent text (DPDP Act); set `PRIVACY_NOTICE_VERSION`.
- [ ] Register DLT and WhatsApp templates and SES (docs/runbooks/credentials-and-setup.md).
- [ ] Have a native speaker review the Telugu copy in `app/whatsapp/replies.py` (listed in `packages/i18n/REVIEW-te.md`).
- [ ] Integrate a UPI payment gateway with split settlement (Razorpay Route or Cashfree Easy Split) via
      signed webhooks → `/v1/ledger/payments` (already idempotent).
- [ ] Production DB: `ALTER DATABASE <db> SET nivasgo.environment = 'production';` (blocks demo photos).
- [ ] Set up backups, point-in-time recovery, and hosting in an India region.
