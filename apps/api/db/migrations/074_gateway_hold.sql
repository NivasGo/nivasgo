-- Booking-amount transfers are held until move-in (ADR 0034 addendum D6). Rent and deposit transfers stay immediate.
-- A booking amount refunded before release is taken back from the held transfer in the same gateway call as the
-- refund, so it never comes out of NivasGo's own balance. Additive: existing transfers have no hold.

-- --- 1. Hold and release ---------------------------------------------------------------------------------------------
ALTER TABLE gateway_transfers
    ADD COLUMN hold_until            timestamptz,   -- NULL: not held. Shortened (never extended) at move-in.
    ADD COLUMN released_at           timestamptz,   -- when the gateway was told to release it
    ADD COLUMN release_failure_code  text CHECK (release_failure_code ~ '^[a-z0-9_]{1,40}$'),
    ADD COLUMN release_tried_at      timestamptz,   -- the last failed release (retried after 15 minutes)
    ADD CONSTRAINT released_was_held CHECK (released_at IS NULL OR (hold_until IS NOT NULL AND status = 'sent'));
CREATE INDEX ON gateway_transfers (hold_until) WHERE hold_until IS NOT NULL AND released_at IS NULL;

-- A sent transfer never changes, except its hold: shortened (never extended or added), released once.
CREATE OR REPLACE FUNCTION gateway_transfers_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE'
       OR (NEW.payment_order_id, NEW.operator_id, NEW.platform_fee_paise)
          IS DISTINCT FROM (OLD.payment_order_id, OLD.operator_id, OLD.platform_fee_paise)
       OR (OLD.fee_paise IS NOT NULL AND NEW.fee_paise IS DISTINCT FROM OLD.fee_paise)
       OR (OLD.amount_paise IS NOT NULL AND (NEW.amount_paise, NEW.deducted_paise)
                                            IS DISTINCT FROM (OLD.amount_paise, OLD.deducted_paise))
       OR (OLD.status <> 'due' AND (NEW.status, NEW.sent_at, NEW.provider_transfer_id, NEW.failure_code,
                                    NEW.attempts)
                                   IS DISTINCT FROM (OLD.status, OLD.sent_at, OLD.provider_transfer_id,
                                                     OLD.failure_code, OLD.attempts))
       OR (NEW.hold_until IS DISTINCT FROM OLD.hold_until
           AND (OLD.hold_until IS NULL OR NEW.hold_until IS NULL OR NEW.hold_until > OLD.hold_until
                OR OLD.released_at IS NOT NULL))
       OR (OLD.released_at IS NOT NULL AND NEW.released_at IS DISTINCT FROM OLD.released_at) THEN
        RAISE EXCEPTION 'a gateway transfer is fixed once planned; once sent only its hold is shortened or released'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;

-- --- 2. A refund that takes back the held transfer in the same gateway call -------------------------------------------
-- (Razorpay: reverse_all; Cashfree: refund_splits.) The amount taken back is kept on the refund when it is sent.
-- The attempt (committed before the gateway call) keeps it too, so a refund whose outcome was lost is recorded with it.
ALTER TABLE refunds ADD COLUMN transfer_reversed_paise bigint NOT NULL DEFAULT 0 CHECK (transfer_reversed_paise >= 0);
ALTER TABLE refund_attempts
    ADD COLUMN transfer_reversed_paise bigint NOT NULL DEFAULT 0 CHECK (transfer_reversed_paise >= 0);

ALTER TABLE gateway_owed_settlements DROP CONSTRAINT gateway_owed_settlements_kind_check;
ALTER TABLE gateway_owed_settlements DROP CONSTRAINT reversal_has_id;
ALTER TABLE gateway_owed_settlements
    ADD CONSTRAINT gateway_owed_settlements_kind_check CHECK (kind IN ('taken_back', 'with_refund', 'deducted')),
    ADD CONSTRAINT reversal_has_id CHECK ((kind IN ('taken_back', 'with_refund')) = (provider_reversal_id IS NOT NULL));

CREATE OR REPLACE FUNCTION gateway_owed_settlements_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owed bigint; settled bigint; transferred bigint; back bigint;
BEGIN
    SELECT amount_paise INTO owed FROM gateway_owed WHERE id = NEW.owed_id FOR UPDATE;
    PERFORM 1 FROM gateway_transfers WHERE id = NEW.transfer_id FOR UPDATE;  -- one take-back at a time per transfer
    SELECT coalesce(sum(amount_paise), 0) INTO settled FROM gateway_owed_settlements WHERE owed_id = NEW.owed_id;
    IF settled + NEW.amount_paise > owed THEN
        RAISE EXCEPTION 'an owed amount is never settled twice' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind IN ('taken_back', 'with_refund') THEN
        SELECT amount_paise INTO transferred FROM gateway_transfers WHERE id = NEW.transfer_id AND status = 'sent';
        SELECT coalesce(sum(amount_paise), 0) INTO back FROM gateway_owed_settlements
            WHERE transfer_id = NEW.transfer_id AND kind IN ('taken_back', 'with_refund');
        IF transferred IS NULL OR back + NEW.amount_paise > transferred THEN
            RAISE EXCEPTION 'never more is taken back than was transferred' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END $$;

-- --- 3. The simulated gateway remembers transfers, holds and reversals (dev and tests only) ---------------------------
-- Like simulated_gateway_refunds: written on its own connection, outside NivasGo's transactions.
CREATE TABLE simulated_gateway_transfers (
    provider_transfer_id  text PRIMARY KEY,
    provider_payment_id   text NOT NULL,
    transfer_ref          text NOT NULL UNIQUE,
    amount_paise          bigint NOT NULL,
    on_hold               boolean NOT NULL,
    released_at           timestamptz,
    reversed_paise        bigint NOT NULL DEFAULT 0,
    created_at            timestamptz NOT NULL DEFAULT now()
);
