# NivasGo

Platform for PGs and hostels in Telangana and Andhra Pradesh (Hyderabad, Vijayawada first).

- **Tenants** find beds that are actually available and verified safe.
- **Owners** run beds, residents, rent, deposits and compliance (web console + app + WhatsApp).
- **Admin console** serves our team and, under strict controls, police and government officials.

**Follow docs/PLAYBOOK.md. H1 and H2 have no exceptions.**

## Working rules

- Run only the tests for files you changed; CI runs the full suite.
- Fewer, bigger PRs: group related fixes into one PR per batch.
- CI runs on GitHub-hosted runners (free: the repo is public): only the jobs a change needs, no re-run after merge,
  no artifacts, no extra jobs "just to check". One PR and one push per batch.
- Before merging any batch that touches `apps/mobile`, run the emulator check on this PC (Maestro;
  docs/runbooks/mobile-device-tests.md) and put the result in the PR. It is not in CI.
- Reports to Srini: 15 lines max. What shipped (PR + commit), what needs Srini, what's next.
- A report says what you saw on screen at which sizes, with the screenshot paths. Test counts are supporting evidence only.
- Ask Srini before starting anything you estimate at over 2 hours: give the estimate and the plan in a few lines.
- No load tests, synthetic big datasets or simulated-user agents unless Srini asks for them.
- Worktrees go under one folder outside the repo, `C:\Users\srini\nivasgo-worktrees\`, at most two at a
  time. When a PR merges, remove its worktree and local branch in the same session. At the end of every run,
  `git worktree list` shows only the main checkout plus worktrees with an open PR.
  One exception, for Windows path length: Android/Maestro builds (APK, Gradle, Maestro install) may use one
  short folder `C:\ngb\`. Delete it at the end of every run. Nothing else goes outside
  `C:\Users\srini\nivasgo-worktrees\` (no `C:\b`, `C:\w`, home-folder build dirs). Every report lists any
  leftover paths outside these two folders.
  On the Mac (Intel, used for iOS): worktrees go under `~/Documents/nivasgo-worktrees/` with the same limits; there
  is no `C:\ngb\` equivalent (Xcode's build output stays in the worktree's git-ignored `apps/mobile/ios/`). Node 24
  and pnpm come from nvm and corepack; Maestro, Colima/Lima and the Docker CLI are official release binaries in
  `~/.local` (checksums checked; no Homebrew, nothing in /usr/local); the system Node is left alone. Xcode 26.6 is
  used through `DEVELOPER_DIR` only. iOS builds: docs/runbooks/ios-release.md.
- Never delete anything outside the repo, `C:\Users\srini\nivasgo-worktrees\`, `C:\ngb\` and (Mac) `~/Documents/nivasgo-worktrees/`. Outside those:
  list it and ask Srini. Inside them: list contents before deleting. Paths from Git Bash (`/c/...`) must be
  converted with `cygpath`/`path.resolve` before use; scripts refuse a path starting with `C:\c\`.
- Design freeze: no new or reworked screen is built until its design is approved, with a row (canvas link or
  screenshot) in `docs/design/APPROVED.md`. Fixes to an approved screen don't need a new row.

## Roles and login

One account per phone number (`users`); what a person may do comes from `role_grants`
(docs/adr/0013). Log in with mobile or a verified email + password (argon2id); a 6-digit code to the mobile
is the fallback and is used only to prove a number (sign-up, guests), reset a password, change contact
details or confirm it's you; sign-up and guest requests verify the mobile with one code (docs/adr/0022). Never log, return or audit a password or its hash.

| Role                        | Scope         | Notes                                                                          |
| --------------------------- | ------------- | ------------------------------------------------------------------------------ |
| tenant                      | none          | Searches, schedules visits, requests to book, pays. Sees only public data.     |
| owner                       | operator      | Everything for their operator; grants warden/staff for it.                     |
| warden                      | operator      | Move-in/out, payments, CCTV checks, register export, availability, photos.     |
| staff                       | operator      | Bed map with first names only. **Never personal data.**                        |
| platform_admin              | none          | Our team: verifies documents, moderates photos, any grant. TOTP.               |
| support, finance, moderator | none          | Platform roles (TOTP). Give each only what its endpoints need.                 |
| authority_user              | authority org | Police/officials: read-only, jurisdiction-scoped, via approved requests. TOTP. |

- Platform roles and authority_user count only after TOTP in the session; 30-min idle timeout.
- Endpoints declare a permission, never a role: `require("residents.read")`. Roles map to permissions and
  scopes only in `app/permissions.py` (docs/adr/0027); the access sweep fails CI on a route without its checks.
  Operator data via `load_property`/`load_stay` (404 for
  other operators); operator-wide endpoints use `active_operator(user)` (`X-Operator-Id`).
- Web/admin keep tokens in httpOnly cookies via `packages/web-session` (never in browser JS);
  mobile keeps the refresh token in expo-secure-store.

## Architecture

```
apps/api            FastAPI, Python 3.12, psycopg 3, plain SQL, Postgres 16 + PostGIS. THE ONLY BACKEND.
apps/web            Next.js (App Router): public tenant site + /owner console.      :3100
apps/admin          Next.js admin console (separate app and domain; OTP + TOTP).    :3101
apps/mobile         Expo + expo-router: one app, tenant and owner modes.           :8091
packages/api-client TypeScript client GENERATED from apps/api/openapi.json.
packages/ui-tokens  Design tokens (docs/design/README.md) → Tailwind v4 theme.css + tokens.ts.
packages/i18n       en + te strings (wording table), Indian money/date formats, REVIEW-te.md.
packages/web-session BFF session cookies + token refresh proxy for the Next apps.
packages/config     Shared tsconfig, ESLint, Prettier.
infra/              docker-compose for local dev; terraform/ for AWS (shared + QA only via the infra.yml workflow; PROD never applied by Claude).
deploy/             AWS QA/PROD box: compose, Caddy, backups, deploy scripts (ADR 0033; docs/deploy/README.md).
docs/adr/           Decision records. docs/runbooks/ how-tos. docs/design/ the UI spec.
```

- The database is the rule engine (ADR 0001): constraints, views and triggers encode business rules.
  Migrations are plain SQL in `apps/api/db/migrations/NNN_name.sql`, applied in order, never edited
  after merge; change things with a new migration.
- Modular monolith: one API, one database, background jobs as separate processes (`worker`).
- Python runs in Docker only (uv inside the image). Node 24 + pnpm 12 on the host.

## NON-NEGOTIABLE rules

**Availability and bookings**

- Availability is DERIVED from stays and bed holds, never typed in. No double-booking: enforce with
  database exclusion constraints, not application checks.

**Money**

- Money is integer paise, end to end. No floats, no rupee decimals in storage or APIs.
- The ledger is append-only; corrections are reversal entries. Never UPDATE/DELETE ledger rows.
- Every payment webhook is signature-verified and idempotent (provider id unique).
- NivasGo never holds tenant money. Tenants pay the owner directly: **Pay by UPI** to the owner's UPI ID (checked once by NivasGo)
  (the owner confirms Received) or **Pay online** through the gateway's split settlement to the owner's linked
  account. Which methods a payment offers comes from owner Payment settings and admin rules (ADR 0034). The owner
  pays any gateway fee; tenants never pay a convenience fee. Both methods confirm through one function: one ledger
  row, receipt and notify() per payment.

**Privacy (DPDP Act)**

- Never store a full Aadhaar number (masked + KYC reference only; a DB CHECK enforces it).
- Keep a consent version + timestamp per resident.
- No personal data in public endpoints, logs, analytics, URLs or error messages.
- Screenshots in the repo (docs/qa and anywhere under docs/) are taken only with seed demo accounts (fake
  names, emails, +91 9000 numbers), never the real QA accounts (srinivas3350…). Shots from real accounts stay
  in the private scratchpad folder (never in the repo; `private/`, `_private/`, `scratchpad/` are git-ignored). The
  pre-commit hook and CI OCR every image added anywhere, in every commit (`scripts/ci/check-doc-images.mjs`).
- Public listings show locality only (no address, no coordinates) until a visit or booking is accepted.
  Distances, distance sorts and map circles use `properties.public_location` (fuzzed 150–400 m by a
  trigger, ADR 0016), never the real location. Device location never leaves the browser.
- Every operator query is scoped by `operator_id`, with tests proving another operator gets 404.
- Every read or export of resident data and every admin/authority action is written to `audit_log`.
- Authority access: read-only, jurisdiction-scoped; resident data only via an approved, time-boxed
  request with a legal reference.

**Files and messaging**

- Files: AWS S3 in ap-south-2 (ADR 0033 hosting, ADR 0030 residency: all personal data, files, backups and logs
  in India) via `POST /v1/uploads` presigned PUTs; MinIO locally (ADR 0014).
  Buckets: **docs** (private, everything), **media** (approved WebP photos only, public via CloudFront) and **backups**.
  Nothing else is ever public; pending/rejected photos never get a public URL. Object keys contain
  no personal data. Private files only via `GET /v1/files/{id}` (checked, audit-logged, ≤ 5 min).
- Photos go through `app/photos.py`: location/EXIF stripped, resized, WebP. No exceptions, including
  seed/demo data. Demo photos carry `is_demo = true` and are blocked in production (app + DB).
- ID documents: never a full Aadhaar image; only UIDAI masked Aadhaar or other IDs (`doc_kind`).
- External services (maps, SMS, WhatsApp, email, push, payments) go through adapters in
  `app/integrations/` or `app/notifications/`: a simulated dev adapter + real adapters chosen by env,
  degrading gracefully (never crash), health logged to `integration_events` (codes only). Every
  variable is listed in `docs/runbooks/go-live-config.md`. Secrets never go in the database.
- Messages only via `notify()` (one outbox, ADR 0015) from a registered template (event, channel,
  language). SMS only DLT templates; email via the AWS SES API (`SES_REGION`, ap-south-2); WhatsApp via the Cloud API.
- Never log OTP codes, tokens, TOTP secrets or message text.

**UI**

- Follow `docs/design/README.md`: tokens (via `@nivasgo/ui-tokens`; CI fails on colours, sizes or fonts
  outside them), 17px body, never below 13px, 44px touch targets, contrast ≥ 4.5:1, the wording table below.
- Telugu + English on every screen. All user-facing strings live in `@nivasgo/i18n`; no hard-coded copy.
- Always give the reason: badges, rejections and deposit deductions carry a reason.
- People see readable references (BK-, VS-, PY-, RF-, MI-; ADR 0027), never a UUID, `ng_` or hex id, on
  any screen, PDF or message. A reference never opens or pays anything.

**Process**

- Never commit secrets. `.env` files are git-ignored; each app has a `.env.example`.
  Production refuses dev secrets/adapters at startup. Credentials list: docs/runbooks/credentials-and-setup.md.
- Ask before adding any paid service or new infrastructure.
- Never hand-write API types in TypeScript. Change the API, run `pnpm gen:api`, commit both.

## Wording (mandatory; from docs/design/README.md)

| Use                                                                               | Never                            |
| --------------------------------------------------------------------------------- | -------------------------------- |
| **Available** (beds)                                                              | free                             |
| **Schedule visit**                                                                | tour, visit first, request visit |
| **Request to book**                                                               | book now, book a bed             |
| **Booking amount** · **Payment due**                                              | token                            |
| **Move-in / Move-out** (Telugu: చేరిక / వెళ్లిపోవడం)                                    | check-in / check-out             |
| **Pending rent**                                                                  | dues                             |
| **Payments** (owner menu item); **Money** only as the owner nav group / phone tab | money (anywhere else)            |
| **Bookings & visits** (tenant menu)                                               | my requests                      |
| **Resident** (owner side)                                                         | tenant (on owner screens)        |
| **Place to live** / **property** (umbrella)                                       | PG / PGs (only as the type name) |
| **List your property** · **Property owner**                                       | List your PG · PG owner          |
| **Move-in** (not a hotel)                                                         | tonight, stay the night          |

This applies to code too: API paths, fields, DB columns and operation ids use the same words
(`move_in_date`, `/v1/pending-rent`, `available_beds`). `apps/api/tests/test_health.py` fails if the
OpenAPI spec contains `check_in`, `check_out`, `free_beds` or `dues`; `packages/i18n` tests ban the
"Never" column in English strings.

Status words: Bed — Available · Held for booking · Occupied · On notice · Repair.
Visit — Requested · Confirmed · New time proposed · Completed · Declined · Expired.
Booking — Requested · Accepted (bed held) · Confirmed (paid) · Moved in · Moved out · Declined · Expired.
Formats: ₹1,38,500 (Indian grouping; `formatPaise`) · "per bed / month" · "Wed, 2 Dec" · "6:00 PM" · IST.

## Commands (PowerShell, from the repo root)

```powershell
pnpm install              # once, and after pulling dependency changes
pnpm dev                  # Docker stack + seed + web (3100) + admin (3101); API on 8000
pnpm dev:mobile           # Expo (set EXPO_PUBLIC_API_URL to your PC's LAN IP for Expo Go)
pnpm dev:down             # stop Docker services
pnpm test                 # API pytest (in Docker) + package tests
pnpm test:api:local       # API tests, locked and time-limited (see "Running tests")
pnpm e2e:spec packages/e2e/tests/owner-mfa.spec.ts   # one e2e spec on a fresh stack (see "Running tests")
pnpm e2e                  # the full e2e suite: CI runs it; not locally
pnpm lint; pnpm typecheck; pnpm build
pnpm gen:api              # API → openapi.json → packages/api-client (commit the result)
pnpm --filter @nivasgo/api seed:reset      # wipe and re-seed demo data
pnpm --filter @nivasgo/i18n review-file    # refresh REVIEW-te.md after changing Telugu strings
```

Log in locally with the demo numbers the seed prints; OTP codes appear in Mailpit
(http://localhost:8125). See docs/runbooks/local-dev-windows.md section 5.

Local ports: Postgres 5442, API 8000, MinIO 9100 (console 9101), Mailpit 8125 (SMTP 1125).
Override with `NIVASGO_*_PORT` env vars. See `docs/runbooks/local-dev-windows.md`.

## Running tests

1. CI is the gate for the full e2e suite. Locally run only the API tests, plus the specific e2e specs you
   changed (e.g. `owner-mfa.spec.ts`), one at a time.
2. Never start a test run while another is running. Before any run, check for and stop leftover processes
   on the test ports, and reset Mailpit and the test database. `scripts/local-test.mjs`
   (`pnpm test:api:local`, `pnpm e2e:spec <spec>`) does this and holds one lock per machine (`.git/nivasgo-test-run.lock`, shared by every worktree; `--wait-lock=<min>` waits for it), so
   a second run refuses to start.
3. No silent waiting. Every long command gets a timeout (API tests 15 min, a single spec 10 min). While
   anything runs in the background, check its log at least every 5 minutes. If it has printed nothing new
   for 10 minutes, or the timeout passes, stop it, save the last 50 lines, and report what happened
   instead of waiting. (`scripts/local-test.mjs` enforces the limits and saves the tail in `.test-runs/`.)
4. If you're blocked or unsure, tell Srini right away in one line. Don't sit idle.

## Conventions

- Branches `feature/…`, `fix/…`, `chore/…`, `setup/…`; small commits with Conventional Commit messages
  (`feat(api): …`, `fix(web): …`); PRs into `main`, CI green before merge.
- API: routes under `/v1` (only provider webhooks are unversioned). Function name = OpenAPI
  operationId = generated client function, so name handlers for what they do (`move_in`, not `post`).
  Every endpoint has a request model and a `response_model` (CI fails on untyped 2xx responses).
- Errors: `raise ApiError(status, "code")` with a code registered in `app/errors.py`; responses are
  `application/problem+json`. Clients switch on `code`, show `errorMessage(locale, code)`.
- Lists: cursor pagination (`app/pagination.py`), never OFFSET.
- SQL: parameterised queries only (`%s` / `%(name)s`), never string formatting with values.
  Load operator-owned rows through helpers that check `operator_id` (`app/auth.py: load_property`).
- Python: ruff (line length 120). TypeScript: strict, ESLint + Prettier (width 100).
- New screens: tokens and `t()` only; check them at 360px and in Telugu.
- Tests hit a real Postgres (+ MinIO for storage); do not mock the database.
- ADR for any decision that is hard to reverse (new service, new datastore, auth model, money flow).

## Definition of done

- Works locally with `pnpm dev`; the API tests and the changed e2e specs pass locally ("Running tests");
  `pnpm lint`, `pnpm typecheck`, `pnpm build` pass; CI runs the full suite, e2e included.
- CI green, including the generated-code check (`pnpm gen:api` produces no diff).
- New behaviour has tests; privacy/scoping rules have tests that prove them (another operator → 404,
  audit row written, no personal data in public responses, nothing secret in logs).
- New messages: catalog rows in en + te, Telugu added to REVIEW-te.md, provider ids listed for registration.
- UI: matches docs/design, uses tokens and the wording table, English and Telugu strings present,
  new Telugu listed in `packages/i18n/REVIEW-te.md`, works at 360px with 44px touch targets.
- Owner navigation check (any PR that changes the owner console's nav or Today): run
  `packages/e2e/shots/nav-check.shots.ts` against the local stack at 390, 768 and 1366. From Today it reaches
  Record rent, Add expense, this month's profit, resident "Mahesh", pay staff "Ramu" and Plan & billing, and
  writes taps per task and "visible without scrolling" to `docs/qa/<date>-nav/NAV-CHECK.md`. A daily task (the
  first four) taking more than 2 taps fails. Put the table in the PR. Nav pattern: docs/design/README.md
  "Console navigation" (owner: bottom bar on phones, grouped sidebar from 768; never a top tab strip).
- Migrations are additive and tested against existing data; no edits to merged migrations.
- No secrets, no personal data in logs, docs updated (README/runbook/ADR) when behaviour changes.

## Merging pull requests

- Changes land on `main` only through PRs with every CI job green.
- Claude may merge its own PR (merge commit, not squash) when **all** of these hold: CI is fully
  green, the definition of done above is met, and the PR description lists what was skipped,
  stubbed or assumed.
- **Do not merge without the user's explicit OK** if the PR changes any of: money, payments or the
  ledger; privacy or personal-data handling; auth, sessions or roles; authority access; or deletes
  or rewrites migrations that have run on a shared environment. Open the PR, say why it needs the
  user's OK, and stop.
- Never force-push to `main`, never rewrite published history, never commit secrets.
- The private repository on GitHub Free has no branch protection: nothing enforces the checks, so never merge
  with a failing or pending check.
