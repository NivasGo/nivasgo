-- 069: Pay by UPI after the fact (ADR 0034 §5, §6, UPI direct PR 3b): a booking amount confirmed after its hold ended,
-- refunds the owner makes from their own UPI app, problems reported about a UPI payment, and the UPI ID masked at the
-- end of the retention period.

-- 1. A late booking amount: the owner may confirm the booking again if its bed is still available (a new hold under
--    the same exclusion constraints decides). The move needs the booking's new active hold (placed first) and a
--    paid Pay by UPI booking amount for this booking whose PY- reference becomes paid_reference.
INSERT INTO request_transitions VALUES ('booking', 'expired', 'confirmed');

CREATE FUNCTION booking_late_confirm_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM bed_holds h WHERE h.booking_id = NEW.id AND h.bed_id = NEW.bed_id
                     AND h.released_at IS NULL)
       OR NOT EXISTS (SELECT 1 FROM payment_orders o WHERE o.booking_id = NEW.id AND o.ref = NEW.paid_reference
                        AND o.payment_method = 'upi_direct' AND o.purpose = 'booking_amount' AND o.status = 'paid') THEN
        RAISE EXCEPTION 'an expired booking is confirmed again only with an active hold and a paid UPI booking amount'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER booking_late_confirm_guard BEFORE UPDATE OF status ON bookings
    FOR EACH ROW WHEN (OLD.status = 'expired' AND NEW.status = 'confirmed')
    EXECUTE FUNCTION booking_late_confirm_guard();

-- 2. Refunds recorded by the owner for money paid straight to them by UPI. NivasGo moves nothing: the owner paid it
--    back from their UPI app and records it (amount = the payment, optional UPI reference, reason).
ALTER TABLE refunds
    ADD COLUMN payment_method payment_method NOT NULL DEFAULT 'gateway',
    ADD COLUMN upi_ref text CHECK (upi_ref ~ '^[0-9]{12}$'),
    ADD CONSTRAINT upi_refund_fields CHECK (payment_method = 'upi_direct' OR upi_ref IS NULL),
    ADD CONSTRAINT upi_refund_recorded CHECK (payment_method = 'gateway'
        OR (status = 'processed' AND created_by IS NOT NULL AND provider_refund_id IS NULL));

-- 3. Report a problem about a Pay by UPI payment (rent, deposit or booking amount): disputes may now be about a
--    payment order instead of a booking. One open report per booking and per payment.
ALTER TABLE disputes
    ALTER COLUMN booking_id DROP NOT NULL,
    ADD COLUMN payment_order_id uuid REFERENCES payment_orders(id),
    ADD COLUMN upi_ref text CHECK (upi_ref ~ '^[0-9]{12}$'),
    DROP CONSTRAINT disputes_kind_check,
    ADD CONSTRAINT disputes_kind_check CHECK (kind IN ('booking_amount', 'refund', 'listing_mismatch', 'conduct',
                                                       'other', 'upi_payment')),
    ADD CONSTRAINT dispute_subject CHECK (booking_id IS NOT NULL OR payment_order_id IS NOT NULL),
    ADD CONSTRAINT upi_payment_dispute CHECK ((kind = 'upi_payment') = (payment_order_id IS NOT NULL));
DROP INDEX one_open_dispute_per_booking;
CREATE UNIQUE INDEX one_open_dispute_per_booking ON disputes (booking_id)
    WHERE status = 'open' AND payment_order_id IS NULL;
CREATE UNIQUE INDEX one_open_dispute_per_payment ON disputes (payment_order_id)
    WHERE status = 'open' AND payment_order_id IS NOT NULL;

-- 4. Retention (Srini, 2026-12-12): with the UPI name, remove_expired_upi_names() also masks the UPI ID itself to
--    "******" + the last 4 characters of the part before the @ + "@handle". Nothing else may change it.
CREATE FUNCTION upi_id_mask(upi text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT '******' || right(split_part(upi, '@', 1), 4) || '@' || split_part(upi, '@', 2)
$$;

ALTER TABLE operator_upi_ids DROP CONSTRAINT operator_upi_ids_upi_id_check;
ALTER TABLE operator_upi_ids ADD CONSTRAINT operator_upi_ids_upi_id_check CHECK (
    (name_removed_at IS NULL AND upi_id ~ '^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$')
    OR (name_removed_at IS NOT NULL AND upi_id ~ '^\*{6}[a-z0-9._-]{1,4}@[a-z][a-z0-9]{1,63}$'));

CREATE OR REPLACE FUNCTION upi_id_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    removing boolean := coalesce(current_setting('nivasgo.upi_name_removal', true), '') = 'on';
    -- The one allowed change: at the end of retention, through remove_expired_upi_names(), name and UPI ID together.
    retention_step boolean := removing AND OLD.name_removed_at IS NULL AND NEW.name_removed_at IS NOT NULL
                              AND NEW.upi_name = 'Removed' AND NEW.upi_id = upi_id_mask(OLD.upi_id)
                              AND upi_id_retention_ended(OLD);
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'UPI ID rows are never deleted' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_snapshot';
    END IF;
    IF (NEW.upi_name IS DISTINCT FROM OLD.upi_name OR NEW.upi_id IS DISTINCT FROM OLD.upi_id
        OR NEW.name_removed_at IS DISTINCT FROM OLD.name_removed_at) AND NOT retention_step THEN
        RAISE EXCEPTION 'a UPI ID row never changes; add a new one' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_snapshot';
    END IF;
    IF NEW.operator_id IS DISTINCT FROM OLD.operator_id OR NEW.property_id IS DISTINCT FROM OLD.property_id
       OR NEW.created_by IS DISTINCT FROM OLD.created_by OR NEW.created_at IS DISTINCT FROM OLD.created_at THEN
        RAISE EXCEPTION 'a UPI ID row never changes; add a new one' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_snapshot';
    END IF;
    IF NEW.status IS DISTINCT FROM OLD.status AND NOT (
           (OLD.status = 'waiting_check' AND NEW.status IN ('active', 'check_failed', 'replaced'))
        OR (OLD.status = 'active' AND NEW.status = 'replaced')) THEN
        RAISE EXCEPTION 'UPI ID status moves forward only' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_status_forward';
    END IF;
    IF OLD.status <> 'waiting_check' AND (
           NEW.checked_by IS DISTINCT FROM OLD.checked_by OR NEW.checked_at IS DISTINCT FROM OLD.checked_at
        OR NEW.check_note IS DISTINCT FROM OLD.check_note) THEN
        RAISE EXCEPTION 'a UPI ID is checked once' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_status_forward';
    END IF;
    RETURN NEW;
END $$;

CREATE OR REPLACE FUNCTION remove_expired_upi_names() RETURNS SETOF uuid LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('nivasgo.upi_name_removal', 'on', true);
    RETURN QUERY
        UPDATE operator_upi_ids u SET upi_name = 'Removed', upi_id = upi_id_mask(u.upi_id), name_removed_at = now()
        WHERE u.name_removed_at IS NULL AND upi_id_retention_ended(u) RETURNING u.id;
    PERFORM set_config('nivasgo.upi_name_removal', 'off', true);
END $$;
