# Changelog

All notable changes to NivasGo. Versions are git tags on `main`; the API reports its version at
`GET /v1/health`. Format: [Keep a Changelog](https://keepachangelog.com/en/1.1.0/).

## [0.2.0] - 2026-12-01

First tagged release: the monorepo foundations, login and roles, uploads and notifications, and
browser smoke tests. No real SMS, WhatsApp, email or storage provider is called yet (see
`docs/runbooks/credentials-and-setup.md`).

### Monorepo foundations ([#1](https://github.com/NivasGo/nivasgo/pull/1))

- pnpm workspaces + Turborepo (TypeScript) and uv (Python, Docker only).
- `apps/api`: the v0.1 backend moved in with its history; routes under `/v1`; wording table
  applied to paths, fields and columns (`move_in_date`, `available_beds`, `/v1/pending-rent`);
  PostGIS location with a GIST index; photo pipeline that strips EXIF/GPS.
- `infra/docker-compose.yml`: Postgres 16 + PostGIS, API, outbox worker, Mailpit, MinIO
  (Chainguard build pinned by digest, ADR 0012); `pnpm dev` brings it up and seeds demo data.
- Packages: generated `api-client`, `ui-tokens` (Tailwind v4 theme), `i18n` (en + te, Indian
  formats, `REVIEW-te.md`), shared `config`.
- Web, admin and mobile (Expo SDK 58) shells showing API status with an EN/తెలుగు switch.
- CI: API (ruff + pytest on PostGIS + MinIO), web/admin/packages, mobile, generated-code drift.
- Docs: CLAUDE.md, ADRs 0009-0012, Windows local-dev runbook.

### Login, roles, uploads and notifications ([#2](https://github.com/NivasGo/nivasgo/pull/2))

- **Typed API:** response models on every endpoint, RFC 9457 problem+json errors with stable
  codes, signed cursor pagination; CI fails on untyped 2xx responses. API version 0.2.0.
- **Login (ADR 0013):** phone OTP (hashed codes, expiry, attempt and rate limits per phone and
  IP, no account enumeration); 15-minute JWTs and rotating refresh tokens with reuse detection;
  `users` + `role_grants` with nine roles and a scope CHECK; TOTP + 30-minute idle timeout for
  platform and authority roles; audit-logged grants. Web and admin keep tokens in httpOnly
  cookies (`packages/web-session`; Lax on web, Strict on admin); mobile uses SecureStore.
- **Uploads (ADR 0014):** presigned PUTs for five purposes, WebP photo pipeline, private and media
  buckets (only approved photos are public), moderation, audit-logged private file access
  (≤ 5 minutes), masked-Aadhaar-only ID documents, retention job (90 days / 3 years, pending legal
  review), demo-photo guard in app and database.
- **Notifications (ADR 0015):** one outbox and template registry; SMS (DLT), WhatsApp, SES email,
  Expo push and a dev log adapter; preferences and quiet hours; OTP by SMS with WhatsApp fallback;
  SES bounce/complaint suppression. In development, SMS/WhatsApp are mirrored to Mailpit.
- Login screens wired on web, admin (OTP + TOTP) and mobile; owner photo upload and admin
  moderation.
- Fixed: the Postgres healthcheck now uses TCP, so a fresh stack no longer starts the API during
  Postgres's first-time init.
- 100 API tests; credentials and key-rotation runbooks.

### Browser smoke tests ([#3](https://github.com/NivasGo/nivasgo/pull/3))

- `packages/e2e` (Playwright): tenant and owner OTP login on web, admin OTP + TOTP enrolment,
  session cookie attributes, and admin cookies never sent to the web app. Runs locally with
  `pnpm e2e` and in CI as a fifth job on the Docker stack.
- CLAUDE.md: rules for when a PR may be merged without the user's OK.
- The mobile app on a phone stays a manual check (runbook section 6).

[0.2.0]: https://github.com/NivasGo/nivasgo/releases/tag/v0.2.0
