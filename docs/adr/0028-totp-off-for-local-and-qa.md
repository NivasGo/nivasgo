# 0028 — Authenticator off for local and QA (TOTP_REQUIRED)

- Status: Accepted (Srini, 4 Dec 2026)
- Date: 2026-12-03
- Phase: brand upgrade, section 2

## Context

Platform roles (admin, support, finance, moderator) and police/officials need an authenticator code
(TOTP) in the session before their roles count (ADR 0013); owners, wardens and staff need one once they
add it (ADR 0026). Hand-verifying the product on a laptop or a QA environment means enrolling an
authenticator for every seeded login, which slows every walkthrough and pushes testers to share
secrets.

## Decision

- `TOTP_REQUIRED` (default `true`). When `false`, `needs_totp()` is false for every role: no enrolment
  and no verification step. `/v1/me` reports `mfa.qa_off = true` and `mfa.satisfied = true`, and the
  admin console skips its authenticator pages and shows a banner: **Authenticator off (QA)**.
- `false` is allowed only when `APP_ENV` is development, test or staging. **Production refuses to start**
  with it (`check_startup_settings`; tested in `tests/test_totp_qa_switch.py`).
- The Railway-shaped local stack (`pnpm local:up`) runs with it off by default;
  `NIVASGO_LOCAL_TOTP_REQUIRED=true` turns it back on. The e2e stack (`infra/docker-compose.yml`) and CI
  keep it on, so the TOTP flows stay tested.

## Consequences

- A staging environment with `TOTP_REQUIRED=false` has weaker admin access: it must hold demo data only.
  The go-live checklist (`docs/runbooks/go-live-config.md`) lists the variable.
- Every other control stays: roles, scopes, audit log, idle timeout, two-admin approval for police
  requests.
