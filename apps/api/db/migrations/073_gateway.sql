-- The gateway (ADR 0034 §2, §3, §6; PR 6): admin rules for online payment, the transfer to the owner after capture
-- for the amount minus the fee the gateway actually charged, that fee in the owner's money book, gateway chargebacks,
-- partial deposit refunds, and a test clock for local/QA time-based flows. Money is integer paise.

-- --- 1. Admin rules: allow or stop online payment by city, operator and/or payment type --------------------------
-- The most specific active rule wins: operator + type, operator, city + type, city, type, everything. Every rule has
-- a reason; a rule is never edited or deleted, only ended (once), so the history stays.
CREATE TABLE payment_gateway_rules (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    city_slug       text REFERENCES cities(slug),
    operator_id     uuid REFERENCES operators(id),
    purpose         payment_purpose,
    online_allowed  boolean NOT NULL,
    reason          text NOT NULL CHECK (length(trim(reason)) BETWEEN 5 AND 300),
    created_by      uuid NOT NULL REFERENCES users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    ended_at        timestamptz,
    ended_by        uuid REFERENCES users(id),
    end_reason      text CHECK (end_reason IS NULL OR length(trim(end_reason)) BETWEEN 5 AND 300),
    CONSTRAINT city_or_operator CHECK (city_slug IS NULL OR operator_id IS NULL),
    CONSTRAINT ended_complete CHECK ((ended_at IS NULL) = (ended_by IS NULL) AND (ended_at IS NULL) = (end_reason IS NULL))
);
CREATE UNIQUE INDEX one_active_gateway_rule ON payment_gateway_rules (city_slug, operator_id, purpose)
    NULLS NOT DISTINCT WHERE ended_at IS NULL;

CREATE FUNCTION payment_gateway_rules_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.ended_at IS NOT NULL
       OR (NEW.city_slug, NEW.operator_id, NEW.purpose, NEW.online_allowed, NEW.reason, NEW.created_by, NEW.created_at)
          IS DISTINCT FROM (OLD.city_slug, OLD.operator_id, OLD.purpose, OLD.online_allowed, OLD.reason,
                            OLD.created_by, OLD.created_at) THEN
        RAISE EXCEPTION 'a gateway rule is only ended, once' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER payment_gateway_rules_guard BEFORE UPDATE OR DELETE ON payment_gateway_rules
    FOR EACH ROW EXECUTE FUNCTION payment_gateway_rules_guard();

-- --- 2. The transfer to the owner, after capture ------------------------------------------------------------------
-- New orders carry no transfer. Once captured, one transfer row is made (in the webhook's transaction) and sent later
-- by the worker (never inside a webhook or a request): the payment minus the gateway's fee as charged (GST included),
-- minus the platform fee (off by default), minus what this owner still owes (below, oldest first). The amount is fixed
-- once, before the first call; every retry sends the same amount under the same reference and looks for an earlier
-- attempt first, so a transfer is never sent twice.
CREATE TABLE gateway_transfers (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_order_id      uuid NOT NULL UNIQUE REFERENCES payment_orders(id),
    operator_id           uuid NOT NULL REFERENCES operators(id),
    fee_paise             bigint CHECK (fee_paise >= 0),           -- NULL until the gateway reports it
    platform_fee_paise    bigint NOT NULL DEFAULT 0 CHECK (platform_fee_paise >= 0),
    deducted_paise        bigint CHECK (deducted_paise >= 0),       -- owed amounts taken from this transfer
    amount_paise          bigint CHECK (amount_paise >= 0),         -- what reaches the owner; fixed once
    status                text NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'sent')),
    provider_transfer_id  text UNIQUE,
    failure_code          text CHECK (failure_code ~ '^[a-z0-9_]{1,40}$'),
    attempts              int NOT NULL DEFAULT 0,
    created_at            timestamptz NOT NULL DEFAULT now(),
    sent_at               timestamptz,
    CONSTRAINT sent_complete CHECK ((status = 'sent') = (sent_at IS NOT NULL AND provider_transfer_id IS NOT NULL)),
    CONSTRAINT planned_complete CHECK ((amount_paise IS NULL) = (deducted_paise IS NULL)
                                       AND (amount_paise IS NULL OR fee_paise IS NOT NULL)),
    CONSTRAINT sent_planned CHECK (status = 'due' OR amount_paise IS NOT NULL)
);
CREATE INDEX ON gateway_transfers (status, created_at) WHERE status = 'due';

-- A sent transfer never changes; a due one keeps its order, and its fee and amount are fixed once set.
CREATE FUNCTION gateway_transfers_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.status <> 'due'
       OR (NEW.payment_order_id, NEW.operator_id, NEW.platform_fee_paise)
          IS DISTINCT FROM (OLD.payment_order_id, OLD.operator_id, OLD.platform_fee_paise)
       OR (OLD.fee_paise IS NOT NULL AND NEW.fee_paise IS DISTINCT FROM OLD.fee_paise)
       OR (OLD.amount_paise IS NOT NULL AND (NEW.amount_paise, NEW.deducted_paise)
                                            IS DISTINCT FROM (OLD.amount_paise, OLD.deducted_paise)) THEN
        RAISE EXCEPTION 'a gateway transfer is fixed once planned and never changes once sent'
            USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER gateway_transfers_guard BEFORE UPDATE OR DELETE ON gateway_transfers
    FOR EACH ROW EXECUTE FUNCTION gateway_transfers_guard();

-- What an owner owes NivasGo's gateway account: one row per processed refund or lost chargeback of a payment that
-- was (or will be) transferred to them, for its full amount. Made once per cause (unique), only when the refund has
-- actually been processed. Append-only.
CREATE TABLE gateway_owed (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id        uuid NOT NULL REFERENCES operators(id),
    payment_order_id   uuid NOT NULL REFERENCES payment_orders(id),
    refund_id          uuid UNIQUE REFERENCES refunds(id),
    dispute_id         uuid UNIQUE,                                 -- payment_disputes(id), below
    amount_paise       bigint NOT NULL CHECK (amount_paise > 0),
    created_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT one_cause CHECK ((refund_id IS NULL) <> (dispute_id IS NULL))
);
CREATE INDEX ON gateway_owed (operator_id, created_at);
CREATE TRIGGER gateway_owed_append_only BEFORE UPDATE OR DELETE ON gateway_owed
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- How each owed amount is settled: taken back from that payment's sent transfer (a reversal at the gateway), or
-- deducted from a later transfer to the same owner. Never more than owed in all (checked below). Append-only.
CREATE TABLE gateway_owed_settlements (
    id                    uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    owed_id               uuid NOT NULL REFERENCES gateway_owed(id),
    transfer_id           uuid NOT NULL REFERENCES gateway_transfers(id),
    kind                  text NOT NULL CHECK (kind IN ('taken_back', 'deducted')),
    amount_paise          bigint NOT NULL CHECK (amount_paise > 0),
    provider_reversal_id  text UNIQUE,
    created_at            timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT reversal_has_id CHECK ((kind = 'taken_back') = (provider_reversal_id IS NOT NULL))
);
CREATE INDEX ON gateway_owed_settlements (owed_id);
CREATE TRIGGER gateway_owed_settlements_append_only BEFORE UPDATE OR DELETE ON gateway_owed_settlements
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

CREATE FUNCTION gateway_owed_settlements_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE owed bigint; settled bigint; transferred bigint; back bigint;
BEGIN
    SELECT amount_paise INTO owed FROM gateway_owed WHERE id = NEW.owed_id FOR UPDATE;
    PERFORM 1 FROM gateway_transfers WHERE id = NEW.transfer_id FOR UPDATE;  -- one take-back at a time per transfer
    SELECT coalesce(sum(amount_paise), 0) INTO settled FROM gateway_owed_settlements WHERE owed_id = NEW.owed_id;
    IF settled + NEW.amount_paise > owed THEN
        RAISE EXCEPTION 'an owed amount is never settled twice' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.kind = 'taken_back' THEN
        SELECT amount_paise INTO transferred FROM gateway_transfers WHERE id = NEW.transfer_id AND status = 'sent';
        SELECT coalesce(sum(amount_paise), 0) INTO back FROM gateway_owed_settlements
            WHERE transfer_id = NEW.transfer_id AND kind = 'taken_back';
        IF transferred IS NULL OR back + NEW.amount_paise > transferred THEN
            RAISE EXCEPTION 'never more is taken back than was transferred' USING ERRCODE = 'check_violation';
        END IF;
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER gateway_owed_settlements_check BEFORE INSERT ON gateway_owed_settlements
    FOR EACH ROW EXECUTE FUNCTION gateway_owed_settlements_check();

-- Gateway calls the worker makes for an owed amount (a take-back), committed before the call so a lost outcome is
-- looked up by its reference instead of being repeated. A work table, like refund_attempts.
CREATE TABLE gateway_takeback_attempts (
    owed_id         uuid PRIMARY KEY REFERENCES gateway_owed(id),
    transfer_id     uuid NOT NULL REFERENCES gateway_transfers(id),
    reversal_ref    text NOT NULL UNIQUE,
    amount_paise    bigint NOT NULL CHECK (amount_paise > 0),
    attempts        int NOT NULL DEFAULT 1,
    attempted_at    timestamptz NOT NULL DEFAULT now(),
    outcome         text CHECK (outcome IN ('taken_back', 'not_possible')),
    resolved_at     timestamptz
);

-- --- 3. Partial refunds: a deposit paid online may be refunded in part (deductions at move-out) ----------------------
-- Still one refund per order (one_refund_per_order); never more than the order, and only a deposit in part.
CREATE FUNCTION refunds_amount_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o payment_orders;
BEGIN
    SELECT * INTO o FROM payment_orders WHERE id = NEW.payment_order_id;
    IF NEW.amount_paise > o.amount_paise
       OR (NEW.amount_paise < o.amount_paise AND o.purpose <> 'deposit') THEN
        RAISE EXCEPTION 'a refund is the full amount, or part of a deposit' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER refunds_amount_check BEFORE INSERT ON refunds FOR EACH ROW EXECUTE FUNCTION refunds_amount_check();

-- --- 4. Gateway chargebacks ---------------------------------------------------------------------------------------
CREATE TABLE payment_disputes (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_order_id     uuid NOT NULL REFERENCES payment_orders(id),
    provider_dispute_id  text NOT NULL UNIQUE,
    amount_paise         bigint NOT NULL CHECK (amount_paise > 0),
    reason_code          text CHECK (reason_code ~ '^[a-z0-9_]{1,40}$'),
    status               text NOT NULL CHECK (status IN ('open', 'won', 'lost', 'closed')),
    respond_by           timestamptz,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now()
);
ALTER TABLE gateway_owed ADD CONSTRAINT gateway_owed_dispute_fk FOREIGN KEY (dispute_id) REFERENCES payment_disputes(id);

-- A dispute moves forward only: open -> won | lost | closed.
CREATE FUNCTION payment_disputes_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR (OLD.status <> 'open' AND NEW.status IS DISTINCT FROM OLD.status)
       OR (NEW.payment_order_id, NEW.provider_dispute_id, NEW.amount_paise)
          IS DISTINCT FROM (OLD.payment_order_id, OLD.provider_dispute_id, OLD.amount_paise) THEN
        RAISE EXCEPTION 'a chargeback only moves forward from open' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER payment_disputes_guard BEFORE UPDATE OR DELETE ON payment_disputes
    FOR EACH ROW EXECUTE FUNCTION payment_disputes_guard();


-- --- 5. Test clock (local and QA only; production refuses TEST_CLOCK at startup) ---------------------------------
-- One row: how far the app's clock (app/clock.py) runs ahead of real time, so reminders, escalations and expiries can
-- be shown without editing data or turning protections off. Read only when TEST_CLOCK=1.
CREATE TABLE test_clock (
    id              boolean PRIMARY KEY DEFAULT true CHECK (id),
    offset_seconds  bigint NOT NULL DEFAULT 0 CHECK (offset_seconds BETWEEN 0 AND 31536000),
    updated_at      timestamptz NOT NULL DEFAULT now()
);

-- --- 6. The money book shows the fees -------------------------------------------------------------------------
CREATE OR REPLACE VIEW money_book AS
-- 1. The book's own entries that stand (not reversed, not reversals).
SELECT 'book'::text AS source, e.id::text AS source_id, e.ref, e.operator_id, e.property_id, e.entry_date,
       e.direction, e.amount_paise, e.method,
       CASE WHEN e.method = 'cash' THEN 'cash' ELSE 'bank' END AS account,
       e.category_id, c.key AS category_key, c.name AS category_name, e.vendor, e.note,
       coalesce(e.receipt_upload_id, ec.receipt_upload_id) AS receipt_upload_id, NULL::text AS document_number,
       NULL::text AS payment_ref, NULL::text AS stay_ref,
       true AS moves_balance, true AS in_profit, e.created_at
FROM book_entries e JOIN book_categories c ON c.id = e.category_id
LEFT JOIN expense_claims ec ON ec.id = e.claim_id
WHERE e.kind = 'entry' AND NOT EXISTS (SELECT 1 FROM book_entries r WHERE r.reverses_id = e.id)
UNION ALL
-- 2. Rent ledger money (rent and booking amounts received, deposits), as it stands: not reversed (the same rule as
-- ledger_effective, which predates ledger_entries.payment_order_id).
SELECT CASE WHEN le.entry_type = 'payment' AND po.purpose = 'booking_amount' THEN 'booking_amount'
            WHEN le.entry_type = 'payment' THEN 'rent' ELSE le.entry_type::text END,
       le.id::text, coalesce(d.number, po.ref, s.ref), p.operator_id, p.id,
       CASE WHEN po.paid_at IS NOT NULL THEN (po.paid_at AT TIME ZONE 'Asia/Kolkata')::date
            ELSE (le.created_at AT TIME ZONE 'Asia/Kolkata')::date END,
       CASE WHEN le.entry_type = 'deposit_refund' THEN 'out' ELSE 'in' END,
       le.amount_paise, coalesce(le.method, 'cash'),
       CASE WHEN coalesce(le.method, 'cash') = 'cash' THEN 'cash' ELSE 'bank' END,
       NULL::uuid, CASE WHEN le.entry_type = 'payment' AND po.purpose = 'booking_amount' THEN 'booking_amount'
                        WHEN le.entry_type = 'payment' THEN 'rent' ELSE le.entry_type::text END,
       NULL::text, NULL::text, NULL::text,
       NULL::uuid, d.number, po.ref, s.ref,
       le.entry_type <> 'deposit_deduction', le.entry_type IN ('payment', 'deposit_deduction'), le.created_at
FROM ledger_entries le
JOIN stays s ON s.id = le.stay_id JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
JOIN properties p ON p.id = r.property_id
LEFT JOIN payment_orders po ON po.id = le.payment_order_id
LEFT JOIN ledger_documents d ON d.ledger_entry_id = le.id
WHERE le.entry_type IN ('payment', 'deposit_received', 'deposit_deduction', 'deposit_refund')
  AND NOT EXISTS (SELECT 1 FROM ledger_entries rv WHERE rv.reverses_entry_id = le.id)
UNION ALL
-- 3. Booking amounts paid through the gateway that are not in the ledger yet (before move-in). Refunded ones are
-- left out: that money went back.
SELECT 'booking_amount', po.id::text, po.ref, po.operator_id, po.property_id,
       (po.paid_at AT TIME ZONE 'Asia/Kolkata')::date, 'in', po.amount_paise,
       CASE WHEN po.method = 'card' THEN 'card' WHEN po.method = 'upi' THEN 'upi' ELSE 'bank' END, 'bank',
       NULL::uuid, 'booking_amount', NULL::text, NULL::text, NULL::text,
       NULL::uuid, NULL::text, po.ref, bk.ref, true, true, po.paid_at
FROM payment_orders po JOIN bookings bk ON bk.id = po.booking_id
WHERE po.purpose = 'booking_amount' AND po.status = 'paid'
  AND NOT EXISTS (SELECT 1 FROM ledger_entries x WHERE x.payment_order_id = po.id AND x.entry_type <> 'reversal')
UNION ALL
-- 4. Online payment fees (migration 073): the fee the gateway charged on each payment transferred to the owner
-- (payment fee + GST, as the gateway reported it), on the day of the transfer. The owner pays it; never the tenant.
SELECT 'gateway_fee', t.id::text, po.ref, po.operator_id, po.property_id,
       (t.sent_at AT TIME ZONE 'Asia/Kolkata')::date, 'out', t.fee_paise, 'bank', 'bank',
       NULL::uuid, 'online_payment_fees', NULL::text, NULL::text, NULL::text,
       NULL::uuid, NULL::text, po.ref, NULL::text, true, true, t.sent_at
FROM gateway_transfers t JOIN payment_orders po ON po.id = t.payment_order_id
WHERE t.status = 'sent' AND t.fee_paise > 0;
