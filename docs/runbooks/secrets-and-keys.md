# Secrets and key rotation

Never log, print or commit any of these. The logging filter redacts tokens, OTPs and TOTP data as a
safety net, but code must not pass them to loggers in the first place.

## Where production secrets live

All production and staging secrets are in **AWS Secrets Manager** (keys, passwords, tokens); non-secret
settings are in **SSM Parameter Store**. ECS injects both into the task as environment variables when it
starts (`infra/terraform`). There is no `.env` file in production: the API refuses to start if it finds
one. Secrets never go in the database, the repo, Terraform outputs or plain task-definition values. To
change one, put a new version in Secrets Manager, then force a new ECS deployment. Database passwords:
`docs/runbooks/database-roles.md`.

## JWT signing keys (`JWT_KEYS`)

Format: `kid:secret[,kid:secret...]`. The **first** key signs new access tokens; **all** listed keys
verify. Secrets must be at least 32 characters. Access tokens live 15 minutes, so rotation is
zero-downtime:

1. Generate a new secret: `python -c "import secrets;print(secrets.token_urlsafe(48))"`.
2. Deploy with the new key **second**: `JWT_KEYS=k2026a:<old>,k2026b:<new>` (all instances can now
   verify tokens signed with either).
3. Deploy with the new key **first**: `JWT_KEYS=k2026b:<new>,k2026a:<old>`.
4. Wait at least 15 minutes (`ACCESS_TOKEN_TTL_SECONDS`), then remove the old key:
   `JWT_KEYS=k2026b:<new>`.

Each step is a new secret version plus a forced ECS deployment. The rotation is tested in
`apps/api/tests/test_db_roles.py`: old tokens verify during the overlap and fail after removal, and an
unknown or missing `kid` is refused.

Refresh tokens are opaque database records and are unaffected. If a key leaked, skip the wait:
remove it immediately (everyone's access token fails once and is refreshed automatically).

## `APP_SECRET`

HMAC key for OTP hashes, rate-limit keys, recovery codes and pagination cursors. Rotating it
invalidates codes sent in the last 5 minutes, current rate-limit windows, unused **TOTP recovery
codes** and in-flight cursors. Rotate only if it leaked, and then ask platform users to regenerate
their recovery codes (re-enrol TOTP).

## `TOTP_ENCRYPTION_KEY`

AES-256-GCM key for TOTP secrets at rest. Rotation needs a re-encryption script (decrypt with the
old key, encrypt with the new) run in one transaction; not built yet. Treat it like a database master
key: in the secret store only, access limited to the API runtime.

## Revoking access quickly

- One person: revoke their grant (`POST /v1/role-grants/{id}/revoke`); for platform/authority roles
  this also ends all their sessions.
- All sessions of a user: `UPDATE auth_sessions SET revoked_at = now(), revoke_reason = 'manual'
WHERE user_id = '<id>' AND revoked_at IS NULL;` (and write an audit_log row).
