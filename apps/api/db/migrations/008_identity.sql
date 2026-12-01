-- 008_identity: one user per phone + role grants (docs/adr/0013). Phone OTP login, sessions with
-- rotating refresh tokens, TOTP for platform/authority roles. Replaces the v0.1 static api_tokens.

CREATE TYPE role_name AS ENUM (
    'tenant',                                      -- no scope
    'owner', 'warden', 'staff',                    -- scoped to an operator
    'platform_admin', 'support', 'finance', 'moderator',  -- platform roles, no scope, TOTP required
    'authority_user'                               -- scoped to an authority org, TOTP required
);

-- Police stations / municipal bodies. Stub: jurisdiction details come with the authority feature.
CREATE TABLE authority_orgs (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name          text NOT NULL,
    kind          text NOT NULL CHECK (kind IN ('police', 'municipal', 'other')),
    jurisdiction  text NOT NULL,
    created_at    timestamptz NOT NULL DEFAULT now()
);

-- app_users becomes users: keeps ids, so every existing FK (stays.created_by, audit_log.actor_id ...)
-- keeps pointing at the same person.
ALTER TABLE app_users RENAME TO users;
ALTER TABLE users ALTER COLUMN name DROP NOT NULL;
ALTER TABLE users
    ADD COLUMN language            text NOT NULL DEFAULT 'en' CHECK (language IN ('en', 'te')),
    ADD COLUMN email               text,
    ADD COLUMN terms_version       text,
    ADD COLUMN terms_accepted_at   timestamptz,
    ADD COLUMN privacy_version     text,
    ADD COLUMN privacy_accepted_at timestamptz,
    ADD COLUMN last_login_at       timestamptz,
    ADD CONSTRAINT users_phone_e164 CHECK (phone ~ '^\+[1-9][0-9]{7,14}$');

CREATE TABLE role_grants (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           uuid NOT NULL REFERENCES users(id),
    role              role_name NOT NULL,
    operator_id       uuid REFERENCES operators(id),
    authority_org_id  uuid REFERENCES authority_orgs(id),
    granted_by        uuid REFERENCES users(id),
    granted_at        timestamptz NOT NULL DEFAULT now(),
    revoked_at        timestamptz,
    revoked_by        uuid REFERENCES users(id),
    revoke_reason     text,
    -- Each role has exactly the right scope.
    CONSTRAINT role_scope_matches CHECK (
        CASE
            WHEN role IN ('owner', 'warden', 'staff') THEN operator_id IS NOT NULL AND authority_org_id IS NULL
            WHEN role = 'authority_user'              THEN authority_org_id IS NOT NULL AND operator_id IS NULL
            ELSE operator_id IS NULL AND authority_org_id IS NULL
        END),
    CHECK (revoked_at IS NOT NULL OR (revoked_by IS NULL AND revoke_reason IS NULL))
);
CREATE UNIQUE INDEX one_active_grant ON role_grants (
    user_id, role,
    coalesce(operator_id, '00000000-0000-0000-0000-000000000000'::uuid),
    coalesce(authority_org_id, '00000000-0000-0000-0000-000000000000'::uuid)
) WHERE revoked_at IS NULL;
CREATE INDEX ON role_grants (user_id) WHERE revoked_at IS NULL;
CREATE INDEX ON role_grants (operator_id) WHERE revoked_at IS NULL;

INSERT INTO role_grants (user_id, role, operator_id)
SELECT id, role::text::role_name, operator_id FROM users;

ALTER TABLE users DROP COLUMN role, DROP COLUMN operator_id;   -- drops the old platform_admin CHECK too
DROP TYPE user_role;
DROP TABLE api_tokens;

-- OTP challenges. Only an HMAC of the code is stored; the code itself exists only in the message.
CREATE TABLE otp_challenges (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    phone        text NOT NULL,
    code_hash    text NOT NULL,
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    attempts     int NOT NULL DEFAULT 0 CHECK (attempts >= 0),
    consumed_at  timestamptz,          -- used, superseded by a newer code, or locked
    CHECK (expires_at > created_at)
);
CREATE INDEX ON otp_challenges (phone, created_at DESC);
CREATE INDEX ON otp_challenges (expires_at);

-- Sliding-window rate limits (Postgres, no Redis). Keys are HMACs: no raw phone numbers or IPs.
CREATE TABLE rate_limit_events (
    id          bigserial PRIMARY KEY,
    bucket      text NOT NULL,
    key_hash    text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON rate_limit_events (bucket, key_hash, created_at);
CREATE INDEX ON rate_limit_events (created_at);

-- A session = one refresh-token family (one login on one device/app).
CREATE TABLE auth_sessions (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id           uuid NOT NULL REFERENCES users(id),
    client            text NOT NULL CHECK (client IN ('web', 'admin', 'mobile')),
    created_at        timestamptz NOT NULL DEFAULT now(),
    last_activity_at  timestamptz NOT NULL DEFAULT now(),
    expires_at        timestamptz NOT NULL,             -- absolute lifetime
    totp_verified_at  timestamptz,                      -- second factor done in this session
    totp_failures     int NOT NULL DEFAULT 0,
    revoked_at        timestamptz,
    revoke_reason     text
);
CREATE INDEX ON auth_sessions (user_id) WHERE revoked_at IS NULL;

CREATE TABLE refresh_tokens (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    session_id   uuid NOT NULL REFERENCES auth_sessions(id),
    token_hash   text NOT NULL UNIQUE,                  -- SHA-256; the token itself is never stored
    created_at   timestamptz NOT NULL DEFAULT now(),
    expires_at   timestamptz NOT NULL,
    used_at      timestamptz,                           -- rotated: using it again = reuse = theft
    replaced_by  uuid REFERENCES refresh_tokens(id)
);
CREATE INDEX ON refresh_tokens (session_id);

-- TOTP secrets must be recoverable to verify codes, so they are encrypted (AES-GCM), not hashed.
CREATE TABLE user_totp (
    user_id            uuid PRIMARY KEY REFERENCES users(id),
    secret_ciphertext  bytea NOT NULL,
    created_at         timestamptz NOT NULL DEFAULT now(),
    confirmed_at       timestamptz,
    last_used_step     bigint            -- rejects replay of the same 30-second code
);

CREATE TABLE totp_recovery_codes (
    id          bigserial PRIMARY KEY,
    user_id     uuid NOT NULL REFERENCES users(id),
    code_hash   text NOT NULL,
    created_at  timestamptz NOT NULL DEFAULT now(),
    used_at     timestamptz
);
CREATE INDEX ON totp_recovery_codes (user_id) WHERE used_at IS NULL;
