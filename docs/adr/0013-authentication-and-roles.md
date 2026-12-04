# 0013 — Phone OTP login, JWT + rotating refresh tokens, role grants, TOTP

**Status:** Accepted (2026-12-01). Login amended by [0022](0022-accounts-guests-and-passwords.md): mobile
codes (10-minute expiry) plus email + password (argon2id), sign-up and guest requests, no auto-created
account at login ("Finish creating your account"). Authorisation amended by [0029](0029-permissions-and-scope.md):
endpoints require a permission; roles map to permissions and scopes in one table.

## Context

Tenants, owners and staff log in with the phone number they already use on WhatsApp; most will
never set a password. Platform staff and police/officials can see personal data, so they need a
second factor and short sessions. One person can hold several roles (an owner who is also a
tenant; a warden working for two PGs). The web apps must not expose tokens to JavaScript.

## Decision

**Identity:** `users` (one per phone) + `role_grants(user_id, role, operator_id, authority_org_id)`.
A database CHECK enforces the scope: owner/warden/staff need an operator, authority_user needs an
authority org (stub table for now), tenant and platform roles (platform_admin, support, finance,
moderator) have none. Grants and revocations are audit-logged; removing a platform/authority grant
revokes all that person's sessions.

**Login:** phone OTP. 6 digits, 5-minute expiry, 5 wrong attempts lock the code, a new request
supersedes older codes. Only an HMAC of the code is stored. Rate limits in Postgres (no Redis), keyed
by HMACs of phone/IP: requests 3 per 15 min and 10 per day per phone, plus per-IP limits on both
request and verify. Requesting a code returns the same response whether or not the number has an
account; the first successful login for a new number creates a tenant account and records the terms
and privacy-notice versions accepted. OTP messages go through the notification outbox (SMS first,
WhatsApp fallback; ADR 0015).

**Tokens:** 15-minute JWT access tokens (HS256, `kid` header; `JWT_KEYS` lists keys, the first signs).
Opaque refresh tokens (stored as SHA-256) rotate on every use. A session = one refresh-token family.
Re-using a rotated token revokes the family and is audit-logged, except within 10 seconds of rotation
(parallel requests from one browser): then the API answers 409 `refresh_superseded` and revokes
nothing. Sessions and grants are read from the database on every request, so revocation is immediate.

**Second factor:** TOTP (RFC 6238) is required before platform roles and authority_user count in a
session (`403 totp_required` otherwise). Secrets are encrypted with AES-256-GCM (`TOTP_ENCRYPTION_KEY`);
codes cannot be replayed; 10 single-use recovery codes (stored as HMACs); 5 failures end the session.
These sessions also have a 12-hour absolute lifetime and a 30-minute idle timeout (server-enforced;
the admin UI also logs out on the client).

**Clients:**

- Web and admin (Next.js) are a backend-for-frontend: server actions call the API and keep both
  tokens in httpOnly, Secure cookies; `proxy.ts` refreshes before rendering (`packages/web-session`).
  Web: `ng_*`, SameSite=Lax. Admin: `nga_*`, SameSite=Strict, on its own domain, so an admin session
  can never ride on the public site.
- Mobile: refresh token in expo-secure-store (this device only), access token in memory.

**Scoping:** `require(*roles)` resolves the operators the matching grants cover; a person working for
several operators sends `X-Operator-Id` for operator-wide endpoints. `load_property`/`load_stay`
return 404 for other operators' data.

## Consequences

- No passwords to leak or reset; SMS/WhatsApp delivery becomes critical (fallback + monitoring).
- Every request costs a session + grants lookup (indexed; acceptable at our scale, cacheable later).
- HS256 means only the API can verify tokens; if another service ever needs to, move to EdDSA.
- Authority access requests (approved, time-boxed, legal reference) are not built yet; the role and
  scope exist so they can be added without changing the model.
