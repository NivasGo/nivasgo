# Architecture Decision Records

| #    | Decision                                                                                                                                | Status                               |
| ---- | --------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------ |
| 0001 | Postgres is the rule engine: constraints, views and triggers encode business rules; no ORM                                              | Accepted                             |
| 0002 | Vacancy is derived from open stays, never stored or typed                                                                               | Accepted                             |
| 0003 | Money is an append-only ledger in integer paise; corrections are reversals                                                              | Accepted                             |
| 0004 | WhatsApp is the primary owner interface; inbound is idempotent, outbound uses an outbox                                                 | Accepted (outbox superseded by 0015) |
| 0005 | Privacy by design: masked IDs only, consent versioned, role-gated personal data, audited exports                                        | Accepted                             |
| 0006 | Compliance requirements are versioned data (`tg-v1`); badges always carry reasons                                                       | Accepted                             |
| 0007 | Modular monolith (one FastAPI service, one Postgres); split only on measured need                                                       | Accepted                             |
| 0008 | Keyword intent parser first; LLM/voice later maps onto the same intents                                                                 | Accepted                             |
| 0009 | [Monorepo layout: pnpm + Turborepo for TypeScript, uv for Python](0009-monorepo-layout.md)                                              | Accepted                             |
| 0010 | [Single backend; TypeScript client generated from OpenAPI](0010-single-backend-generated-client.md)                                     | Accepted                             |
| 0011 | [Design tokens package shared by web, admin and mobile](0011-design-tokens-package.md)                                                  | Accepted                             |
| 0012 | [Local object storage: MinIO (Chainguard build) for dev only; R2 everywhere else](0012-local-object-storage.md)                         | Accepted (R2 superseded by 0030)     |
| 0013 | [Phone OTP login, JWT + rotating refresh tokens, role grants, TOTP](0013-authentication-and-roles.md)                                   | Accepted                             |
| 0014 | [Presigned uploads, two buckets, photo pipeline, private files, retention](0014-uploads-and-files.md)                                   | Accepted                             |
| 0015 | [One notification outbox, template registry, channel adapters](0015-notifications.md)                                                   | Accepted                             |
| 0016 | [Search, fuzzed public location, maps adapters (one vendor for map + geocoding)](0016-search-and-public-location.md)                    | Proposed (needs review)              |
| 0017 | [Visits, booking requests, bed holds: DB state machines, one exclusion constraint](0017-visits-bookings-holds.md)                       | Proposed (needs review)              |
| 0018 | [Owner console: resident consent by code, PDF exports, team visibility](0018-owner-console-consent-and-exports.md)                      | Proposed (needs review)              |
| 0019 | [Online payments through gateway split settlement](0019-payments-split-settlement.md)                                                   | Proposed (needs review)              |
| 0020 | [Verified-stay reviews: eligibility, moderation, Bayesian rating](0020-verified-stay-reviews.md)                                        | Proposed (needs review)              |
| 0021 | [Admin console, data rights (DPDP) and disputes](0021-admin-console-and-data-rights.md)                                                 | Proposed (needs review)              |
| 0022 | [Accounts: mobile codes, email + password, sign-up and guest requests](0022-accounts-guests-and-passwords.md)                           | Proposed (needs review)              |
| 0023 | [Authority access: jurisdiction views, approved requests, watermarked exports](0023-authority-access.md)                                | Proposed (needs review)              |
| 0024 | [Mobile app: session on the device, push, deep links, offline owner actions, EAS](0024-mobile-app.md)                                   | Proposed (needs review)              |
| 0025 | [Least-privilege database roles, production secrets and log scrubbing](0025-database-roles-and-secrets.md)                              | Proposed (needs review)              |
| 0026 | [Malware scanning, security events, owner authenticator and new-device notices](0026-malware-scanning-security-events-and-owner-mfa.md) | Proposed (needs review)              |
| 0027 | [Readable references](0027-readable-references.md)                                                                                      | Accepted                             |
| 0028 | [Authenticator off for local and QA (`TOTP_REQUIRED`; production refuses it)](0028-totp-off-for-local-and-qa.md)                        | Accepted                             |
| 0029 | [Authorise by permission and scope, not role name](0029-permissions-and-scope.md)                                                       | Proposed (needs review)              |
| 0030 | [Data residency: all personal data in AWS ap-south-1 (Mumbai); Cloudflare only at the edge](0030-data-residency.md)                     | Proposed (needs review)              |
| 0031 | [Owner pricing: plans, size categories, pricing rules, price lock and GST invoices](0031-owner-pricing.md)                              | Accepted                             |
| 0032 | [Daily operations and money: money book, staff, tasks, complaints, Today](0032-daily-operations-and-money.md)                           | Accepted                             |

ADRs 0001–0008 came with the v0.1 API and are kept inline below. New ADRs are one file each
(`NNNN-short-title.md`): Context, Decision, Consequences.

## 0001 — Postgres as the rule engine

**Context:** Double-booked beds, edited payments and leaked IDs are the failures that destroy
trust. Rules enforced only in application code get bypassed by scripts, admin tools and bugs.
**Decision:** Enforce the critical rules in the database: an exclusion constraint for bed
overlaps, a trigger making the ledger append-only, a CHECK constraint rejecting unmasked
Aadhaar numbers, and partial unique indexes for idempotency. Use plain SQL through psycopg 3.
**Consequences:** Tests need a real Postgres (accepted). Rules hold even if the API is bypassed.

## 0002 — Derived vacancy

**Decision:** `bed_status` and `property_vacancy` are views over open stays. Freshness is the
latest stay event or explicit confirmation; public search hides anything older than 7 days.
(Since 2026-12-04 the steps are settings: owner reminder at 5 days, "Availability may be out of date" at 7,
out of search at 14; see docs/runbooks/go-live-config.md.)
**Why:** Typed-in vacancy fields go stale within days, and stale vacancy kills a marketplace.

## 0003 — Append-only ledger

**Decision:** Integer paise, one row per event, UPDATE/DELETE blocked by a trigger, and
corrections posted as `reversal` rows. Balances are views. Check-out must settle the deposit exactly.
**Why:** Deposit disputes are the #1 tenant complaint. An immutable trail with a reason for every
deduction is the product's trust story and future "deposit reliability" score.

## 0004 — WhatsApp-first, outbox pattern

**Decision:** Webhooks are verified with HMAC and deduplicated by provider message id. Replies are
written to `wa_outbox` in the same transaction and sent by a worker (`FOR UPDATE SKIP LOCKED`).
**Why:** Fast webhook acknowledgement, safe retries, and no message is sent for a rolled-back change.

## 0005 — Privacy by design

**Decision:** Never store a full Aadhaar number (DB CHECK); store a masked number plus a
DigiLocker/KYC reference. Store the consent version and time per resident. Staff never see
personal data. Every register export is written to `audit_log`. Public endpoints expose no
residents and no street address.

## 0006 — Compliance as versioned data

**Decision:** `compliance_requirements(rules_version, doc_type, only_if_food)`. The badge view
returns `eligible` plus `reasons[]`. Owners upload documents; only platform staff can verify them.
**Why:** Rules differ by city and change over time; a badge without reasons is a liability.

## 0007 — Modular monolith

**Decision:** One deployable service with routers per module, one database, and background jobs
as separate processes. Revisit at more than ~5k properties or when a team boundary needs it.

## 0008 — Intents before AI

**Decision:** A deterministic keyword parser (Unicode-category tokeniser, which is safe for
Telugu combining marks). A later LLM or voice layer only _translates_ into these intents, so
behaviour stays testable.
