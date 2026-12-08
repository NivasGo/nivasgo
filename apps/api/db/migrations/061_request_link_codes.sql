-- Short opaque links for the SMS and push about a new visit or booking request (Srini, 2026-12-08).
-- A DLT SMS variable holds 30 characters and no message may show a raw id, so the message carries
-- https://<host>/r/<code>: 8 random characters (no 0/O/1/I, never only hex), one per owner alert, valid 7 days.
-- The code is only a locator: the console resolves it for a logged-in owner or warden of the same operator
-- (another operator: 404), then opens the request. Resolving never changes the request.
CREATE TABLE request_link_codes (
    code        text PRIMARY KEY CHECK (code ~ '^[A-HJ-NP-Z2-9]{8}$' AND code ~ '[G-HJ-NP-Z]'),
    kind        text NOT NULL CHECK (kind IN ('booking', 'visit')),
    booking_id  uuid REFERENCES bookings (id) ON DELETE CASCADE,
    visit_id    uuid REFERENCES visits (id) ON DELETE CASCADE,
    operator_id uuid NOT NULL REFERENCES operators (id),
    created_at  timestamptz NOT NULL DEFAULT now(),
    expires_at  timestamptz NOT NULL DEFAULT now() + interval '7 days',
    CHECK ((kind = 'booking' AND booking_id IS NOT NULL AND visit_id IS NULL)
        OR (kind = 'visit' AND visit_id IS NOT NULL AND booking_id IS NULL))
);
CREATE INDEX ON request_link_codes (expires_at);
