-- Password login on mobile (docs/adr/0022, amended 2026-12-05): a mobile number + password logs in, so codes
-- (SMS cost) are only for the first check of a number, a reset, a contact change, "Confirm it's you" and an
-- optional fallback.

-- 'reset': "Forgot password" on the Mobile tab. A code to the account's own mobile, bound to that user, lets
-- them set a new password (every session then ends).
ALTER TABLE otp_challenges DROP CONSTRAINT otp_challenges_purpose_check;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_challenges_purpose_check
    CHECK (purpose IN ('login', 'contact', 'reauth', 'reset'));
ALTER TABLE otp_challenges DROP CONSTRAINT otp_contact_has_user;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_contact_has_user
    CHECK ((purpose IN ('contact', 'reauth', 'reset')) = (user_id IS NOT NULL));
ALTER TABLE otp_challenges DROP CONSTRAINT otp_reauth_is_for_phone;
ALTER TABLE otp_challenges ADD CONSTRAINT otp_reauth_is_for_phone
    CHECK (purpose NOT IN ('reauth', 'reset') OR phone IS NOT NULL);

-- "Set a password to log in faster": shown after a code login to an account without a password; "Not now"
-- hides it for 7 days.
ALTER TABLE users ADD COLUMN password_prompt_dismissed_at timestamptz;

-- "Set a password to track this request" on a guest's confirmation page. The guest's session ends at once
-- (ADR 0022), so the page holds a one-time ticket instead (15 minutes, used once, only its hash stored; the
-- web keeps it in an httpOnly cookie). It sets a first password only, never changes one.
CREATE TABLE password_tickets (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    user_id     uuid NOT NULL REFERENCES users(id),
    token_hash  text NOT NULL UNIQUE,
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL,
    used_at     timestamptz,
    CHECK (expires_at > created_at)
);
CREATE INDEX ON password_tickets (user_id);
