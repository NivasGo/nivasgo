-- 083_email_signup_and_guest_links: sign-up by email and guest requests confirmed by an emailed link (docs/adr/0036 §4-6).

-- 1. An owner's sign-up asks for "Property name or legal name"; "List your property" uses it as the business name.
ALTER TABLE users ADD COLUMN signup_business_name text
    CHECK (signup_business_name IS NULL OR length(btrim(signup_business_name)) BETWEEN 3 AND 80);

-- 2. Guest requests (Schedule visit / Request to book without an account): the request waits here until the guest
--    opens the link emailed to them (24 hours, one use, only a SHA-256 of the 32-byte token is stored). Opening it
--    proves the inbox: the account for that email is found or created (email verified) and the request is made as
--    that account. Rows are deleted a day after they expire (app/retention.py); the visit or booking keeps what the
--    owner needs.
CREATE TABLE guest_requests (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    kind            text NOT NULL CHECK (kind IN ('visit', 'booking')),
    property_id     uuid NOT NULL REFERENCES properties(id),
    name            text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
    email           text NOT NULL CHECK (email = lower(email) AND length(email) BETWEEN 3 AND 254),
    phone           text NOT NULL CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
    language        text NOT NULL CHECK (language IN ('en', 'te')),
    details         jsonb NOT NULL,
    terms_version   text NOT NULL,
    privacy_version text NOT NULL,
    token_hash      text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    created_at      timestamptz NOT NULL DEFAULT now(),
    expires_at      timestamptz NOT NULL,
    confirmed_at    timestamptz,
    user_id         uuid REFERENCES users(id),
    visit_id        uuid REFERENCES visits(id),
    booking_id      uuid REFERENCES bookings(id),
    CONSTRAINT guest_request_expiry CHECK (expires_at > created_at AND expires_at <= created_at + interval '24 hours'),
    CONSTRAINT guest_request_confirmed CHECK ((confirmed_at IS NULL) = (user_id IS NULL)),
    CONSTRAINT guest_request_result CHECK (
        (confirmed_at IS NULL AND visit_id IS NULL AND booking_id IS NULL)
        OR (confirmed_at IS NOT NULL AND kind = 'visit' AND visit_id IS NOT NULL AND booking_id IS NULL)
        OR (confirmed_at IS NOT NULL AND kind = 'booking' AND booking_id IS NOT NULL AND visit_id IS NULL))
);
CREATE INDEX guest_requests_expires ON guest_requests (expires_at);
CREATE INDEX guest_requests_email ON guest_requests (email, created_at DESC);

-- 3. A reset link also verifies the address it was sent to (opening it proves the inbox), but only if that is still
--    the account's email when it is used.
ALTER TABLE password_resets ADD COLUMN email text;
