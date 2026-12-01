# Nivas — PG & Hostel Operating Platform (v0.1)

> "Nivas" is a working codename. Rename freely.

The core of an **owner-first operating system for PGs and hostels** in the Telugu states.
It produces **live, trustworthy vacancy data** and a **Safe Stay compliance badge** as
by-products of the owner's daily work: check-ins, rent and the police register.

## What's in v0.1

| Area | What it does |
|---|---|
| Inventory | Property → room → bed. Beds are created automatically from the room's sharing count. |
| Stays | Check-in and check-out with consent capture, masked ID only, and the girls/boys policy enforced. |
| Vacancy | **Calculated from stays, never typed.** Freshness comes from stay activity or owner confirmation. |
| Money | Append-only ledger (DB trigger). Prorated monthly billing, idempotent UPI payments, reversals, dues. |
| Deposits | Check-out must settle the deposit exactly: deductions (each with a reason) + refund = deposit held. |
| Compliance | Required documents as data (`tg-v1` rules), expiry tracking, platform-verified documents, CCTV health checks. |
| Safe Stay badge | A database view with **explicit reasons**, e.g. `fire_noc:expired`, `cctv:2_not_working`. |
| Police register | CSV export of current residents. Owner/warden only, and every export is audit-logged. |
| Public search | No auth, **no personal data, no street address**. Only fresh listings with free beds. |
| WhatsApp | Signed and idempotent webhook. Commands in Telugu, English and Tenglish (`ఖాళీ`, `బకాయి`, `అవును`, `vacancy`, `dues`, `yes`). Replies go through an outbox. |
| Jobs | Weekly vacancy-confirmation ping (template message) and the outbox sender. |

## Run it

```bash
cp .env.example .env
docker compose up --build            # API on :8000, docs at http://localhost:8000/docs
docker compose exec api python -m scripts.bootstrap \
    --operator "Sri Sai Hostels" --owner "Ramesh" --phone +919876543210
# use the printed token:  Authorization: Bearer <token>
```

Without Docker: Postgres 16 with the `btree_gist` and `pgcrypto` extensions, then
`pip install -r requirements.txt && python -m app.migrate && uvicorn app.main:app --reload`.

## Test it

```bash
TEST_DATABASE_URL=postgresql://postgres:postgres@localhost:5432/nivas_test pytest -q
```

The 35 tests run against a **real Postgres**, because the constraints, views and triggers *are*
the business rules. The test database is dropped and recreated on each run.

## Layout

```
app/
  main.py            FastAPI app + DB-constraint → HTTP error mapping
  db.py, auth.py     pool, per-request transaction, bearer auth, roles, tenant isolation, audit
  routers/           properties, stays, ledger, compliance (+ register export), public, whatsapp
  whatsapp/          parser (te/en), replies (copy), outbox (+ Cloud API sender)
db/migrations/       001 core · 002 ledger · 003 compliance · 004 messaging
jobs/                vacancy_ping.py · send_outbox.py
scripts/bootstrap.py onboard an operator + owner token
docs/adr/            architecture decision records
tests/               35 tests
```

## Roles

| Role | Can do |
|---|---|
| owner | everything for their operator; billing runs; ledger reversals; compliance uploads |
| warden | check-in/out, payments, CCTV checks, register export, vacancy confirm |
| staff | bed map (first names only) and compliance status. **No personal data.** |
| platform_admin | verifies compliance documents (owners cannot self-verify) |

## Before go-live (not done yet)

- [ ] Confirm the **Form A column order** with the local police station (Cyberabad / Hyderabad / Rachakonda).
- [ ] Have a lawyer review the privacy notice and consent text (DPDP Act); set `PRIVACY_NOTICE_VERSION`.
- [ ] Get WhatsApp **message templates** approved (`vacancy_check_v1`) and onboard via a BSP or Meta direct.
- [ ] Have a native speaker review the Telugu copy in `app/whatsapp/replies.py`.
- [ ] Replace static bearer tokens with WhatsApp-OTP login + short-lived JWTs.
- [ ] Integrate a UPI payment gateway (Razorpay or Cashfree) via webhooks → `/ledger/payments` (already idempotent).
- [ ] Store files (documents, CCTV photos) in private object storage with signed URLs. v0.1 stores URLs only.
- [ ] Set up backups, point-in-time recovery, and hosting in an India region.
