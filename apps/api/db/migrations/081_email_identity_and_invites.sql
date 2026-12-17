-- 081_email_identity_and_invites: email + password is how everyone signs in; residents and team join by invite link
-- (docs/adr/0036). The mobile number stays on every account as a contact, but only a number proven by a code counts
-- as the person's own.

-- 1. Mobile numbers: verified (proven by a code) or just a contact. Every account that ever finished a code login or
--    sign-up proved its number; rows an owner created by typing a team member's number (never logged in) did not.
ALTER TABLE users ADD COLUMN phone_verified_at timestamptz;
UPDATE users SET phone_verified_at = coalesce(terms_accepted_at, last_login_at, created_at)
WHERE phone IS NOT NULL AND (terms_accepted_at IS NOT NULL OR last_login_at IS NOT NULL);
ALTER TABLE users
    ADD CONSTRAINT users_verified_phone_present CHECK (phone_verified_at IS NULL OR phone IS NOT NULL);
-- Unique only among verified numbers: anyone may type any contact number, nobody can claim one without a code.
ALTER TABLE users DROP CONSTRAINT app_users_phone_key;
CREATE UNIQUE INDEX users_verified_phone ON users (phone) WHERE phone_verified_at IS NOT NULL;
CREATE INDEX users_phone ON users (phone) WHERE phone IS NOT NULL;

-- 2. Email is the sign-in identity: one account per address, verified or not (sign-up with a used address answers
--    like a new one and mails "You already have an account"). Unverified copies of an address someone else holds
--    are dropped (never more than a typed address on a guest or sign-up form; the verified holder keeps it).
UPDATE users u SET email = NULL
WHERE u.email IS NOT NULL AND u.email_verified_at IS NULL
  AND EXISTS (SELECT 1 FROM users x WHERE x.email = u.email AND x.id <> u.id
                AND (x.email_verified_at IS NOT NULL OR x.created_at < u.created_at
                     OR (x.created_at = u.created_at AND x.id < u.id)));
DROP INDEX users_verified_email;
CREATE UNIQUE INDEX users_email_unique ON users (email) WHERE email IS NOT NULL;

-- 3. A resident record belongs to the tenant account that accepted its invite (ADR 0036 §8).
ALTER TABLE residents ADD COLUMN user_id uuid REFERENCES users(id);
CREATE INDEX residents_user ON residents (user_id) WHERE user_id IS NOT NULL;
ALTER TABLE residents ADD CONSTRAINT residents_id_operator UNIQUE (id, operator_id);

-- 4. Invite links: one-time, 7 days, revocable; only a SHA-256 of the 32-byte token is stored. A resident invite
--    links residents.user_id; a team invite creates the warden/staff grant it carries (and, when it names a person
--    on the payroll, links staff_members.user_id).
CREATE TABLE invites (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id     uuid NOT NULL REFERENCES operators(id),
    kind            text NOT NULL CHECK (kind IN ('resident', 'team')),
    resident_id     uuid,
    role            role_name,
    name            text CHECK (name IS NULL OR length(btrim(name)) BETWEEN 1 AND 80),
    phone           text CHECK (phone IS NULL OR phone ~ '^\+[1-9][0-9]{7,14}$'),
    staff_member_id uuid REFERENCES staff_members(id),
    token_hash      text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    created_by      uuid NOT NULL REFERENCES users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    expires_at      timestamptz NOT NULL,
    used_at         timestamptz,
    used_by         uuid REFERENCES users(id),
    revoked_at      timestamptz,
    FOREIGN KEY (resident_id, operator_id) REFERENCES residents (id, operator_id),
    CONSTRAINT invite_resident_shape CHECK ((kind = 'resident') = (resident_id IS NOT NULL)),
    CONSTRAINT invite_team_shape CHECK (kind <> 'team' OR (role IN ('warden', 'staff') AND name IS NOT NULL
                                                           AND phone IS NOT NULL)),
    CONSTRAINT invite_resident_has_no_role CHECK (kind <> 'resident' OR (role IS NULL AND staff_member_id IS NULL)),
    CONSTRAINT invite_expiry CHECK (expires_at > created_at AND expires_at <= created_at + interval '7 days'),
    CONSTRAINT invite_used_by CHECK ((used_at IS NULL) = (used_by IS NULL)),
    CONSTRAINT invite_used_or_revoked CHECK (used_at IS NULL OR revoked_at IS NULL)
);
-- One live invite per person: a new one revokes the old first.
CREATE UNIQUE INDEX invites_one_live_resident ON invites (resident_id)
    WHERE kind = 'resident' AND used_at IS NULL AND revoked_at IS NULL;
CREATE UNIQUE INDEX invites_one_live_team ON invites (operator_id, phone)
    WHERE kind = 'team' AND used_at IS NULL AND revoked_at IS NULL;
CREATE INDEX invites_operator ON invites (operator_id, created_at DESC);

-- A staff_members row named by a team invite belongs to the same operator.
CREATE FUNCTION invite_staff_member_same_operator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.staff_member_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM staff_members m WHERE m.id = NEW.staff_member_id AND m.operator_id = NEW.operator_id) THEN
        RAISE EXCEPTION 'the staff member is not on this operator''s payroll'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'invite_staff_member_operator';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER invites_staff_member_operator BEFORE INSERT OR UPDATE OF staff_member_id ON invites
    FOR EACH ROW EXECUTE FUNCTION invite_staff_member_same_operator();
