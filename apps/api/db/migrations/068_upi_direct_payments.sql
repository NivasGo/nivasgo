-- 068: Pay by UPI orders, the new-owner guard for booking amounts by UPI, and UPI name retention (ADR 0034).

-- 1. A payment order is either through the gateway (as 0019) or Pay by UPI straight to the owner's UPI ID. A UPI
--    order points at the operator_upi_ids row it was sent to (a snapshot: rows never change, 067), never at a
--    gateway or account. Status: created -> pending (the tenant says "I've paid") -> paid (the owner or a warden
--    tapped Received) | failed (Not received, with the reason) | expired (never paid). Received on a failed or
--    expired order still counts (the owner found the money later), as the 014 transition trigger allows.
CREATE TYPE payment_method AS ENUM ('gateway', 'upi_direct');
ALTER TABLE payment_orders
    ADD COLUMN payment_method payment_method NOT NULL DEFAULT 'gateway',
    ALTER COLUMN provider DROP NOT NULL,
    ALTER COLUMN payment_account_id DROP NOT NULL,
    ADD COLUMN upi_id_id uuid REFERENCES operator_upi_ids(id),
    ADD COLUMN tenant_upi_ref text CHECK (tenant_upi_ref ~ '^[0-9]{12}$'),
    ADD COLUMN tenant_says_paid_at timestamptz,
    ADD COLUMN confirmed_by uuid REFERENCES users(id),
    ADD COLUMN not_received_by uuid REFERENCES users(id),
    ADD COLUMN not_received_reason text CHECK (length(trim(not_received_reason)) BETWEEN 5 AND 300),
    ADD CONSTRAINT payment_method_fields CHECK (
        CASE payment_method
            WHEN 'gateway' THEN provider IS NOT NULL AND payment_account_id IS NOT NULL AND upi_id_id IS NULL
                                AND tenant_upi_ref IS NULL AND confirmed_by IS NULL AND not_received_by IS NULL
            ELSE upi_id_id IS NOT NULL AND provider IS NULL AND payment_account_id IS NULL
                 AND provider_order_id IS NULL AND provider_payment_id IS NULL AND platform_fee_paise = 0
        END),
    ADD CONSTRAINT upi_not_received_reason CHECK ((not_received_by IS NULL) = (not_received_reason IS NULL));

-- 'paid' needs proof: the gateway's payment id (gateway) or who tapped Received (UPI).
ALTER TABLE payment_orders DROP CONSTRAINT payment_orders_check3;
ALTER TABLE payment_orders ADD CONSTRAINT paid_has_proof CHECK (status NOT IN ('paid', 'refunded') OR (paid_at IS NOT NULL
    AND CASE payment_method WHEN 'gateway' THEN provider_payment_id IS NOT NULL ELSE confirmed_by IS NOT NULL END));

-- One open Pay by UPI order per booking, and per stay and payment type: tapping Pay again shows the same PY-.
CREATE UNIQUE INDEX one_open_upi_order_per_booking ON payment_orders (booking_id)
    WHERE payment_method = 'upi_direct' AND status IN ('created', 'pending');
CREATE UNIQUE INDEX one_open_upi_order_per_stay ON payment_orders (stay_id, purpose)
    WHERE payment_method = 'upi_direct' AND status IN ('created', 'pending') AND stay_id IS NOT NULL;
CREATE INDEX upi_orders_to_confirm ON payment_orders (operator_id, created_at)
    WHERE payment_method = 'upi_direct' AND status IN ('created', 'pending');

-- The UPI ID a UPI order goes to belongs to the order's operator.
CREATE FUNCTION upi_order_operator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.upi_id_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM operator_upi_ids WHERE id = NEW.upi_id_id AND operator_id = NEW.operator_id) THEN
        RAISE EXCEPTION 'the UPI ID belongs to another operator' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_order_operator';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER upi_order_operator BEFORE INSERT OR UPDATE OF upi_id_id, operator_id ON payment_orders
    FOR EACH ROW EXECUTE FUNCTION upi_order_operator();

-- 2. New-owner guard: booking amounts by UPI only for operators with 3 completed move-ins or 60 days since NivasGo
--    first accepted one of their UPI IDs; a finance/platform admin may allow it earlier (who, when, why: audited).
ALTER TABLE operators
    ADD COLUMN booking_upi_allowed_by uuid REFERENCES users(id),
    ADD COLUMN booking_upi_allowed_at timestamptz,
    ADD COLUMN booking_upi_allowed_reason text CHECK (length(trim(booking_upi_allowed_reason)) BETWEEN 5 AND 300),
    ADD CONSTRAINT booking_upi_allowed_all CHECK (
        (booking_upi_allowed_by IS NULL) = (booking_upi_allowed_at IS NULL)
        AND (booking_upi_allowed_by IS NULL) = (booking_upi_allowed_reason IS NULL));

-- 3. Retention: a UPI ID row is kept 8 years after it stopped being used (replaced or refused, and the last order
--    sent to it), the longest record period for payment records (Income Tax Act s.44AA / Rule 6F; CGST Act s.36).
--    After that, its UPI name may be removed by one path only: remove_expired_upi_names(), which the worker runs
--    and audit-logs. The UPI ID itself stays with the payment records it explains.
ALTER TABLE operator_upi_ids ADD COLUMN name_removed_at timestamptz,
    ADD CONSTRAINT upi_name_removed CHECK (name_removed_at IS NULL OR upi_name = 'Removed');

CREATE FUNCTION upi_id_retention_ended(r operator_upi_ids) RETURNS boolean LANGUAGE sql STABLE AS $$
    SELECT r.status IN ('replaced', 'check_failed')
       AND coalesce(r.replaced_at, r.checked_at) < now() - interval '8 years'
       AND NOT EXISTS (SELECT 1 FROM payment_orders o WHERE o.upi_id_id = r.id
                       AND greatest(o.created_at, o.updated_at) >= now() - interval '8 years')
$$;

CREATE OR REPLACE FUNCTION upi_id_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    removing boolean := coalesce(current_setting('nivasgo.upi_name_removal', true), '') = 'on';
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'UPI ID rows are never deleted' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_snapshot';
    END IF;
    -- The one allowed change to the name: removal after the retention period, through remove_expired_upi_names().
    IF NEW.upi_name IS DISTINCT FROM OLD.upi_name AND NOT (
           removing AND NEW.upi_name = 'Removed' AND OLD.name_removed_at IS NULL AND NEW.name_removed_at IS NOT NULL
           AND upi_id_retention_ended(OLD)) THEN
        RAISE EXCEPTION 'a UPI ID row never changes; add a new one' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_snapshot';
    END IF;
    IF NEW.name_removed_at IS DISTINCT FROM OLD.name_removed_at AND NEW.upi_name IS NOT DISTINCT FROM OLD.upi_name THEN
        RAISE EXCEPTION 'name_removed_at is set only when the name is removed' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_snapshot';
    END IF;
    IF NEW.upi_id IS DISTINCT FROM OLD.upi_id
       OR NEW.operator_id IS DISTINCT FROM OLD.operator_id OR NEW.property_id IS DISTINCT FROM OLD.property_id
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

-- Returns the ids whose names it removed (the caller writes one audit row with them).
CREATE FUNCTION remove_expired_upi_names() RETURNS SETOF uuid LANGUAGE plpgsql AS $$
BEGIN
    PERFORM set_config('nivasgo.upi_name_removal', 'on', true);
    RETURN QUERY
        UPDATE operator_upi_ids u SET upi_name = 'Removed', name_removed_at = now()
        WHERE u.name_removed_at IS NULL AND upi_id_retention_ended(u) RETURNING u.id;
    PERFORM set_config('nivasgo.upi_name_removal', 'off', true);
END $$;
