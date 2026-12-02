-- 018_accounts: sign-up, guest requests and email + password login (docs/adr/0022). Mobile login is a
-- 6-digit code; email login is email + password (argon2id); guests prove their mobile with a code.

-- One verified email per user, unique across users. An unverified email may sit on a user (saved from a
-- sign-up or guest form, with a verify link sent) until it is verified or someone else verifies it.
-- Before this migration no screen or endpoint wrote users.email: only staff tooling did. Those addresses
-- are lowercased and, where well-formed and unique, kept as verified so existing messages still reach them.
UPDATE users SET email = lower(email) WHERE email IS NOT NULL AND email <> lower(email);
ALTER TABLE users
    ADD COLUMN email_verified_at timestamptz,
    ADD CONSTRAINT users_email_format CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND email = lower(email)) NOT VALID,
    ADD CONSTRAINT users_verified_email_present CHECK (email_verified_at IS NULL OR email IS NOT NULL);
UPDATE users u SET email_verified_at = now()
WHERE u.email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$' AND (SELECT count(*) FROM users x WHERE x.email = u.email) = 1;
CREATE UNIQUE INDEX users_verified_email ON users (email) WHERE email_verified_at IS NOT NULL;
CREATE INDEX users_email ON users (email) WHERE email IS NOT NULL;

-- Codes: for a phone (SMS/WhatsApp) or an email (SES). 'login' proves control of the identifier (log in,
-- sign up, guest request); 'contact' adds or changes one on a signed-in user's account (session_id: the
-- session that asked, kept when the change ends the others); 'reauth' goes to the user's own mobile to
-- confirm it's them before a sensitive change. Email codes for 'contact' also carry a one-time verify
-- link (only its hash is stored).
ALTER TABLE otp_challenges
    ALTER COLUMN phone DROP NOT NULL,
    ADD COLUMN email           text CHECK (email = lower(email)),
    ADD COLUMN purpose         text NOT NULL DEFAULT 'login' CHECK (purpose IN ('login', 'contact', 'reauth')),
    ADD COLUMN user_id         uuid REFERENCES users(id),
    ADD COLUMN session_id      uuid REFERENCES auth_sessions(id),
    ADD COLUMN link_hash       text UNIQUE,
    ADD COLUMN link_expires_at timestamptz,
    ADD CONSTRAINT otp_one_identifier CHECK ((phone IS NULL) <> (email IS NULL)),
    ADD CONSTRAINT otp_contact_has_user CHECK ((purpose IN ('contact', 'reauth')) = (user_id IS NOT NULL)),
    ADD CONSTRAINT otp_reauth_is_for_phone CHECK (purpose <> 'reauth' OR phone IS NOT NULL),
    ADD CONSTRAINT otp_link_is_for_email CHECK (
        (link_hash IS NULL) = (link_expires_at IS NULL) AND (link_hash IS NULL OR email IS NOT NULL));
CREATE INDEX ON otp_challenges (email, created_at DESC) WHERE email IS NOT NULL;
CREATE INDEX ON otp_challenges (user_id) WHERE user_id IS NOT NULL;

-- A verified mobile with no account yet: "Finish creating your account" (15 minutes, used once).
-- Only a hash of the token is stored.
CREATE TABLE signup_tickets (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash  text NOT NULL UNIQUE,
    phone       text NOT NULL CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    CHECK (expires_at > created_at)
);

-- Email login: an argon2id hash (never returned, logged or audited). Erased accounts keep none.
ALTER TABLE users
    ADD COLUMN password_hash       text CHECK (password_hash LIKE '$argon2id$%'),
    ADD COLUMN password_changed_at timestamptz,
    ADD CONSTRAINT users_erased_has_no_password CHECK (erased_at IS NULL OR password_hash IS NULL);

-- Step-up re-authentication: a session proves its user again (password, or a code to their own mobile)
-- before changing the mobile, the email, the password or asking for erasure. Logging in counts.
ALTER TABLE auth_sessions ADD COLUMN reauth_at timestamptz;

-- "Forgot password?": single-use links, 30 minutes; only a SHA-256 of the 32-byte token is stored.
CREATE TABLE password_resets (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id),
    token_hash  text NOT NULL UNIQUE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    CHECK (expires_at > created_at)
);
CREATE INDEX ON password_resets (user_id) WHERE used_at IS NULL;
CREATE INDEX ON password_resets (expires_at);
CREATE INDEX ON signup_tickets (expires_at);

-- A listing goes live only when its business has an owner with a verified mobile and a verified email.
CREATE FUNCTION properties_listing_needs_verified_owner() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.listed AND (TG_OP = 'INSERT' OR NOT OLD.listed) AND NOT EXISTS (
        SELECT 1 FROM role_grants g JOIN users u ON u.id = g.user_id
        WHERE g.operator_id = NEW.operator_id AND g.role = 'owner' AND g.revoked_at IS NULL
          AND u.active AND u.phone IS NOT NULL AND u.email_verified_at IS NOT NULL) THEN
        RAISE EXCEPTION 'A listing needs an owner with a verified mobile and email'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'listing_needs_verified_owner';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER properties_listing_needs_verified_owner BEFORE INSERT OR UPDATE OF listed ON properties
    FOR EACH ROW EXECUTE FUNCTION properties_listing_needs_verified_owner();
