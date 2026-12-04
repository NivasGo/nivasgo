-- 033_app_waitlist_opt_in: the owner-app waitlist becomes double opt-in (Srini, 2026-12-03). An email gets a
-- confirm link, a mobile number a 6-digit code; only a keyed hash is stored, with an expiry and a try count.
-- Only confirmed rows may get the launch notice (CHECK below); unconfirmed ones are deleted after 7 days
-- (app/routers/support.py: purge_expired). Additive: existing rows stay, unconfirmed, and age out.

ALTER TABLE app_waitlist
    ADD COLUMN confirm_hash       text,
    ADD COLUMN confirm_expires_at timestamptz,
    ADD COLUMN confirm_attempts   smallint NOT NULL DEFAULT 0,
    ADD COLUMN confirmed_at       timestamptz;

-- No launch notice has been sent yet, so no existing row breaks this.
ALTER TABLE app_waitlist ADD CONSTRAINT app_waitlist_notify_confirmed_only
    CHECK (notified_at IS NULL OR confirmed_at IS NOT NULL);

-- One index over both kinds of contact, so "ask again" can update the same row (ON CONFLICT).
CREATE UNIQUE INDEX app_waitlist_contact ON app_waitlist ((coalesce(phone, lower(email))));
DROP INDEX app_waitlist_phone;
DROP INDEX app_waitlist_email;
