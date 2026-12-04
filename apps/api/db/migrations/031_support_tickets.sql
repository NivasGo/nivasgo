-- 031_support_tickets: "Write to us" on /contact, the grievance complaint form, and "Tell me when it's ready"
-- for the owner app (sections 3b, 3e, 3g). Personal data: a name and a mobile number or email. Read only by
-- support roles in the admin console (audit-logged); never in public responses or logs.

CREATE TABLE support_tickets (
    id          uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ref         text NOT NULL UNIQUE CHECK (ref ~ '^NG-[0-9A-Z]{6}$'),      -- what the person quotes
    topic       text NOT NULL
                CHECK (topic IN ('booking', 'payment', 'safety', 'listing', 'account', 'other', 'grievance')),
    name        text NOT NULL CHECK (length(trim(name)) BETWEEN 2 AND 80),
    phone       text CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
    email       text CHECK (length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
    booking_ref text CHECK (length(booking_ref) BETWEEN 1 AND 40),
    message     text NOT NULL CHECK (length(trim(message)) BETWEEN 10 AND 2000),
    language    text NOT NULL CHECK (language IN ('en', 'te', 'hi')),
    status      text NOT NULL DEFAULT 'open' CHECK (status IN ('open', 'closed')),
    closed_by   uuid REFERENCES users(id),
    closed_at   timestamptz,
    close_note  text CHECK (length(trim(close_note)) BETWEEN 2 AND 500),
    created_at  timestamptz NOT NULL DEFAULT now(),
    CHECK (phone IS NOT NULL OR email IS NOT NULL),
    CHECK ((status = 'closed') = (closed_at IS NOT NULL))
);
CREATE INDEX support_tickets_queue ON support_tickets (status, created_at);

-- People who asked to hear when the owner app is in the stores. One row per mobile number or email.
-- Double opt-in: an email gets a confirm link, a mobile number a 6-digit code (only a keyed hash is stored, with
-- an expiry and a try count). Only confirmed rows get the launch notice; unconfirmed ones are deleted after 7
-- days (app/routers/support.py: purge_expired).
CREATE TABLE app_waitlist (
    id                 bigserial PRIMARY KEY,
    phone              text CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
    email              text CHECK (length(email) <= 254 AND email ~ '^[^@[:space:]]+@[^@[:space:]]+\.[^@[:space:]]+$'),
    language           text NOT NULL CHECK (language IN ('en', 'te', 'hi')),
    created_at         timestamptz NOT NULL DEFAULT now(),
    confirm_hash       text,
    confirm_expires_at timestamptz,
    confirm_attempts   smallint NOT NULL DEFAULT 0,
    confirmed_at       timestamptz,
    notified_at        timestamptz,
    CHECK ((phone IS NULL) <> (email IS NULL)),
    CHECK (notified_at IS NULL OR confirmed_at IS NOT NULL)   -- the launch notice goes to confirmed entries only
);
CREATE UNIQUE INDEX app_waitlist_contact ON app_waitlist ((coalesce(phone, lower(email))));
