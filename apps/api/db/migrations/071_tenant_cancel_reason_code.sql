-- A tenant cancels a visit or booking with a ready reason (stored as a code, shown in each reader's language) or in
-- their own words, never both. Owner and system cancellations keep writing cancel_reason as before.

ALTER TABLE visits ADD COLUMN cancel_reason_code text
    CHECK (cancel_reason_code IN ('found_other', 'plans_changed', 'too_far'));
ALTER TABLE visits ADD CONSTRAINT visit_cancel_one_reason
    CHECK (cancel_reason_code IS NULL OR cancel_reason IS NULL);

ALTER TABLE bookings ADD COLUMN cancel_reason_code text
    CHECK (cancel_reason_code IN ('found_other', 'plans_changed', 'too_far'));
ALTER TABLE bookings ADD CONSTRAINT booking_cancel_one_reason
    CHECK (cancel_reason_code IS NULL OR cancel_reason IS NULL);
ALTER TABLE bookings DROP CONSTRAINT booking_cancel_has_reason;
ALTER TABLE bookings ADD CONSTRAINT booking_cancel_has_reason CHECK (
    status <> 'cancelled' OR cancel_reason_code IS NOT NULL OR length(trim(coalesce(cancel_reason, ''))) >= 3);
