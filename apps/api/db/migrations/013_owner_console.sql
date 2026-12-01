-- Phase 5: owner console.
--   * move-in with the resident's consent confirmed by an OTP on their own phone
--     (consent_challenges); residents record how consent was given.
--   * stays: expected move-out date (notice) and the booking a stay came from.
--   * deposit deductions can carry a photo (private upload, purpose deduction_photo).
--   * operators: who onboarded them (self-service onboarding from "List your PG").

ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'deduction_photo';

CREATE TABLE consent_challenges (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id     uuid NOT NULL REFERENCES operators(id),
    property_id     uuid NOT NULL REFERENCES properties(id),
    phone           text NOT NULL CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
    code_hash       text NOT NULL,                       -- HMAC; the code itself is never stored
    notice_version  text NOT NULL,
    language        text NOT NULL CHECK (language IN ('en', 'te')),
    attempts        int NOT NULL DEFAULT 0 CHECK (attempts <= 5),
    expires_at      timestamptz NOT NULL,
    verified_at     timestamptz,
    used_at         timestamptz,                          -- by exactly one move-in
    created_by      uuid NOT NULL REFERENCES users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    CHECK (used_at IS NULL OR verified_at IS NOT NULL)
);
CREATE INDEX ON consent_challenges (phone, created_at DESC);

ALTER TABLE residents
    ADD COLUMN consent_method       text NOT NULL DEFAULT 'legacy'
        CHECK (consent_method IN ('otp', 'legacy')),
    ADD COLUMN consent_challenge_id uuid UNIQUE REFERENCES consent_challenges(id),
    ADD CONSTRAINT otp_consent_has_challenge
        CHECK (consent_method <> 'otp' OR consent_challenge_id IS NOT NULL);

ALTER TABLE stays
    ADD COLUMN expected_move_out_date date,
    ADD COLUMN booking_id uuid UNIQUE REFERENCES bookings(id),
    ADD CONSTRAINT expected_move_out_after_move_in
        CHECK (expected_move_out_date IS NULL OR expected_move_out_date >= move_in_date);

ALTER TABLE ledger_entries
    ADD COLUMN evidence_upload_id uuid REFERENCES uploads(id);

ALTER TABLE operators
    ADD COLUMN created_by uuid REFERENCES users(id),
    ADD COLUMN email      text CHECK (email ~ '^[^@\s]+@[^@\s]+\.[^@\s]+$');

-- On-notice beds free up on the expected move-out date when one is set.
CREATE OR REPLACE VIEW bed_availability AS
SELECT b.id AS bed_id, b.label AS bed_label, r.id AS room_id, r.label AS room_label, r.floor,
       r.property_id, r.sharing, r.ac, r.attached_bath, r.monthly_rent_paise,
       coalesce(r.deposit_paise, r.monthly_rent_paise) AS deposit_paise,
       s.id AS stay_id,
       CASE WHEN NOT b.active                    THEN 'repair'
            WHEN s.id IS NOT NULL AND s.notice_given_on IS NOT NULL THEN 'on_notice'
            WHEN s.id IS NOT NULL                THEN 'occupied'
            WHEN h.id IS NOT NULL                THEN 'held'
            ELSE 'available' END AS status,
       CASE WHEN NOT b.active OR h.id IS NOT NULL THEN NULL
            WHEN s.id IS NULL                    THEN current_date
            WHEN s.notice_given_on IS NOT NULL
                 THEN greatest(current_date + 1,
                               coalesce(s.expected_move_out_date, s.notice_given_on + p.notice_days))
            END AS available_from
FROM beds b
JOIN rooms r      ON r.id = b.room_id
JOIN properties p ON p.id = r.property_id
LEFT JOIN stays s ON s.bed_id = b.id AND s.move_out_date IS NULL
LEFT JOIN bed_holds h ON h.bed_id = b.id AND h.released_at IS NULL;
