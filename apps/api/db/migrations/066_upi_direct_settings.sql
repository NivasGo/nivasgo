-- Pay by UPI, part 1 (ADR 0034): the owner's UPI IDs, which ways to pay each payment type offers, and how long an
-- accepted booking holds its bed. Additive only; nothing existing changes meaning.

-- The UPI ID tenants pay straight to. One per operator, optionally one per property (overrides the operator's).
-- NivasGo checks the UPI name against the owner's KYC once before tenants see it (status 'active').
CREATE TABLE operator_upi_ids (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id   uuid NOT NULL REFERENCES operators(id),
    property_id   uuid REFERENCES properties(id),        -- NULL = the operator's; set = this property's own
    upi_id        text NOT NULL CHECK (upi_id ~ '^[a-z0-9][a-z0-9._-]{1,255}@[a-z][a-z0-9]{1,63}$'),  -- stored lower-case
    upi_name      text NOT NULL CHECK (length(trim(upi_name)) BETWEEN 2 AND 100),  -- as the owner says it shows
    status        text NOT NULL DEFAULT 'waiting_check'
                  CHECK (status IN ('waiting_check', 'active', 'check_failed', 'replaced')),
    checked_by    uuid REFERENCES users(id),
    checked_at    timestamptz,
    check_note    text CHECK (length(trim(check_note)) BETWEEN 5 AND 300),
    created_by    uuid NOT NULL REFERENCES users(id),
    created_at    timestamptz NOT NULL DEFAULT now(),
    replaced_at   timestamptz,
    CONSTRAINT upi_id_checked CHECK (status <> 'active' OR (checked_by IS NOT NULL AND checked_at IS NOT NULL)),
    CONSTRAINT upi_id_check_failed_reason CHECK (status <> 'check_failed' OR check_note IS NOT NULL),
    CONSTRAINT upi_id_replaced_at CHECK ((status = 'replaced') = (replaced_at IS NOT NULL))
);
-- At most one live UPI ID for the operator and one per property.
CREATE UNIQUE INDEX one_live_operator_upi_id ON operator_upi_ids (operator_id)
    WHERE property_id IS NULL AND status IN ('waiting_check', 'active');
CREATE UNIQUE INDEX one_live_property_upi_id ON operator_upi_ids (property_id)
    WHERE property_id IS NOT NULL AND status IN ('waiting_check', 'active');

-- A property's UPI ID must belong to that property's operator.
CREATE FUNCTION upi_id_property_operator() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.property_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM properties WHERE id = NEW.property_id AND operator_id = NEW.operator_id) THEN
        RAISE EXCEPTION 'the property belongs to another operator' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_property_operator';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER upi_id_property_operator BEFORE INSERT OR UPDATE OF operator_id, property_id ON operator_upi_ids
    FOR EACH ROW EXECUTE FUNCTION upi_id_property_operator();

-- Which ways to pay each payment type offers. No row = the default for that type (app/pay_options.py).
CREATE TABLE operator_payment_settings (
    operator_id     uuid NOT NULL REFERENCES operators(id),
    purpose         payment_purpose NOT NULL,
    upi_enabled     boolean NOT NULL,
    online_enabled  boolean NOT NULL,
    updated_by      uuid NOT NULL REFERENCES users(id),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (operator_id, purpose),
    CONSTRAINT one_way_to_pay CHECK (upi_enabled OR online_enabled)
);

-- How long an accepted booking holds its bed for the booking amount. NULL = the platform default
-- (BOOKING_HOLD_HOURS, 24); an owner may choose 12 to 48 hours.
ALTER TABLE operators ADD COLUMN booking_hold_hours integer CHECK (booking_hold_hours BETWEEN 12 AND 48);
