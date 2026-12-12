-- Refund due on a Pay by UPI booking amount (Srini, 2026-12-12). A booking amount the owner received by UPI that holds
-- no booking (the booking was cancelled, or the hold had ended) is a refund due until the owner records it. The worker
-- reminds the owner at 2 and 4 days and escalates at 7 (app/upi_payments.py: refund_followups): one row here per
-- payment. While an escalation is not cleared by support, the operator's booking amounts go through the gateway only
-- (app/pay_options.py). Clearing is support's decision, recorded with a reason and audit-logged; a row is never
-- deleted and, once cleared, stays cleared.

CREATE TABLE upi_refund_escalations (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_order_id  uuid NOT NULL UNIQUE REFERENCES payment_orders(id),
    operator_id       uuid NOT NULL REFERENCES operators(id),
    due_since         timestamptz NOT NULL,
    escalated_at      timestamptz NOT NULL DEFAULT now(),
    cleared_at        timestamptz,
    cleared_by        uuid REFERENCES users(id),
    clear_reason      text CHECK (length(trim(clear_reason)) BETWEEN 5 AND 500),
    CONSTRAINT escalation_clear_complete CHECK (
        (cleared_at IS NULL) = (cleared_by IS NULL) AND (cleared_at IS NULL) = (clear_reason IS NULL))
);
CREATE INDEX upi_refund_escalations_open ON upi_refund_escalations (operator_id) WHERE cleared_at IS NULL;

CREATE FUNCTION upi_refund_escalation_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'an escalated refund is never deleted' USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.cleared_at IS NOT NULL
       OR NEW.payment_order_id <> OLD.payment_order_id OR NEW.operator_id <> OLD.operator_id
       OR NEW.due_since <> OLD.due_since OR NEW.escalated_at <> OLD.escalated_at THEN
        RAISE EXCEPTION 'an escalated refund changes only once, when support clears it' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER upi_refund_escalation_guard BEFORE UPDATE OR DELETE ON upi_refund_escalations
    FOR EACH ROW EXECUTE FUNCTION upi_refund_escalation_guard();

-- A ready refund reason the owner picked (shown to the tenant in their language); `reason` keeps the English text for
-- the record and the ledger.
ALTER TABLE refunds ADD COLUMN reason_code text CHECK (reason_code IN ('booking_cancelled', 'no_bed_held'));
