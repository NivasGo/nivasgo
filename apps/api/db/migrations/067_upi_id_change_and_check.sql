-- 067: changing a UPI ID and NivasGo's check of its UPI name (ADR 0034, UPI direct PR 2).
--
-- A change waits for the check while tenants keep paying the old, checked UPI ID: per scope (the operator's own,
-- or one property's override) there is at most one active row AND at most one row waiting for the check. When
-- NivasGo finds the name matches, the waiting row becomes active and the old one replaced, in one transaction.
--
-- A row is a snapshot: its UPI ID, name, operator, property and creator never change, and rows are never
-- deleted, so a payment that points at a row (payment_orders.upi_id_id, PR 3) keeps the UPI ID it was sent to.
-- Status only moves forward: waiting_check -> active | check_failed | replaced; active -> replaced.

DROP INDEX one_live_operator_upi_id;
DROP INDEX one_live_property_upi_id;
CREATE UNIQUE INDEX one_active_operator_upi_id ON operator_upi_ids (operator_id)
    WHERE property_id IS NULL AND status = 'active';
CREATE UNIQUE INDEX one_waiting_operator_upi_id ON operator_upi_ids (operator_id)
    WHERE property_id IS NULL AND status = 'waiting_check';
CREATE UNIQUE INDEX one_active_property_upi_id ON operator_upi_ids (property_id)
    WHERE property_id IS NOT NULL AND status = 'active';
CREATE UNIQUE INDEX one_waiting_property_upi_id ON operator_upi_ids (property_id)
    WHERE property_id IS NOT NULL AND status = 'waiting_check';

-- The person who added a UPI ID never checks it.
ALTER TABLE operator_upi_ids ADD CONSTRAINT upi_id_checked_by_someone_else
    CHECK (checked_by IS NULL OR checked_by <> created_by);

CREATE FUNCTION upi_id_snapshot() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'UPI ID rows are never deleted' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'upi_id_snapshot';
    END IF;
    IF NEW.upi_id IS DISTINCT FROM OLD.upi_id OR NEW.upi_name IS DISTINCT FROM OLD.upi_name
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

CREATE TRIGGER upi_id_snapshot BEFORE UPDATE OR DELETE ON operator_upi_ids
    FOR EACH ROW EXECUTE FUNCTION upi_id_snapshot();
