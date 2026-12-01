-- 014_payments: online payments through a gateway's split settlement (ADR 0019).
--
-- NivasGo never holds tenant money: every order names the operator's linked account (Razorpay
-- Route) or vendor (Cashfree Easy Split) and the gateway settles to it directly. These tables
-- record orders, signed webhook events, refunds, pay links and numbered documents; the ledger
-- stays the single source of truth for what a resident owes.

-- Where an operator gets paid, per provider. Bank details live with the provider, never here.
CREATE TABLE payment_accounts (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id          uuid NOT NULL REFERENCES operators(id),
    provider             text NOT NULL CHECK (provider IN ('razorpay', 'cashfree', 'simulated')),
    provider_account_id  text NOT NULL CHECK (provider_account_id ~ '^[A-Za-z0-9_\-]{3,64}$'),
    status               text NOT NULL DEFAULT 'pending' CHECK (status IN ('pending', 'active', 'suspended')),
    bank_last4           text CHECK (bank_last4 ~ '^[0-9]{4}$'),
    created_by           uuid REFERENCES users(id),
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    UNIQUE (operator_id, provider),
    UNIQUE (provider, provider_account_id)
);

-- Platform fee: OFF by default. One row. Changes are audit-logged by the API.
CREATE TABLE platform_fee_settings (
    id          boolean PRIMARY KEY DEFAULT true CHECK (id),
    enabled     boolean NOT NULL DEFAULT false,
    fee_bps     integer NOT NULL DEFAULT 0 CHECK (fee_bps BETWEEN 0 AND 1000),   -- max 10%
    applies_to  text[] NOT NULL DEFAULT '{}'
                CHECK (applies_to <@ ARRAY['booking_amount', 'rent', 'deposit']::text[]),
    updated_by  uuid REFERENCES users(id),
    updated_at  timestamptz NOT NULL DEFAULT now()
);
INSERT INTO platform_fee_settings DEFAULT VALUES;

CREATE TYPE payment_purpose AS ENUM ('booking_amount', 'rent', 'deposit');
CREATE TYPE payment_order_status AS ENUM ('created', 'pending', 'paid', 'failed', 'expired', 'refunded');

CREATE TABLE payment_orders (
    id                   uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    reference            text NOT NULL UNIQUE CHECK (reference ~ '^ng_[0-9a-f]{24}$'),  -- receipt/order_id sent to the gateway
    operator_id          uuid NOT NULL REFERENCES operators(id),
    property_id          uuid NOT NULL REFERENCES properties(id),
    purpose              payment_purpose NOT NULL,
    booking_id           uuid REFERENCES bookings(id),
    stay_id              uuid REFERENCES stays(id),
    payer_user_id        uuid REFERENCES users(id),
    amount_paise         bigint NOT NULL CHECK (amount_paise >= 100),
    platform_fee_paise   bigint NOT NULL DEFAULT 0 CHECK (platform_fee_paise >= 0),
    provider             text NOT NULL CHECK (provider IN ('razorpay', 'cashfree', 'simulated')),
    payment_account_id   uuid NOT NULL REFERENCES payment_accounts(id),
    provider_order_id    text UNIQUE,
    status               payment_order_status NOT NULL DEFAULT 'created',
    provider_payment_id  text UNIQUE,
    method               text CHECK (method IN ('upi', 'card', 'netbanking', 'wallet', 'other')),
    failure_code         text CHECK (failure_code ~ '^[a-z0-9_]{1,40}$'),
    expires_at           timestamptz NOT NULL,
    paid_at              timestamptz,
    created_at           timestamptz NOT NULL DEFAULT now(),
    updated_at           timestamptz NOT NULL DEFAULT now(),
    CHECK (platform_fee_paise < amount_paise),
    CHECK ((purpose = 'booking_amount') = (booking_id IS NOT NULL)),
    CHECK (purpose = 'booking_amount' OR stay_id IS NOT NULL),
    CHECK (status <> 'paid' OR (provider_payment_id IS NOT NULL AND paid_at IS NOT NULL))
);
CREATE INDEX ON payment_orders (status, created_at) WHERE status IN ('created', 'pending');
CREATE INDEX ON payment_orders (booking_id) WHERE booking_id IS NOT NULL;
CREATE INDEX ON payment_orders (stay_id) WHERE stay_id IS NOT NULL;
-- A second successful payment for the same booking is refunded by the API, never applied twice.

-- Order status moves forward only. 'paid' can only become 'refunded' (full refund).
CREATE FUNCTION payment_order_transition() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.status = OLD.status THEN
        NEW.updated_at := now();
        RETURN NEW;
    END IF;
    IF NOT (
        (OLD.status IN ('created', 'pending') AND NEW.status IN ('pending', 'paid', 'failed', 'expired'))
        OR (OLD.status IN ('failed', 'expired') AND NEW.status = 'paid')     -- late success still counts
        OR (OLD.status = 'paid' AND NEW.status = 'refunded')
    ) THEN
        RAISE EXCEPTION 'payment order % cannot go from % to %', OLD.id, OLD.status, NEW.status
            USING ERRCODE = 'check_violation';
    END IF;
    IF OLD.status = 'paid' AND (NEW.amount_paise <> OLD.amount_paise
                                OR NEW.provider_payment_id IS DISTINCT FROM OLD.provider_payment_id) THEN
        RAISE EXCEPTION 'a paid order is immutable' USING ERRCODE = 'check_violation';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END $$;
CREATE TRIGGER payment_orders_transition BEFORE UPDATE ON payment_orders
    FOR EACH ROW EXECUTE FUNCTION payment_order_transition();
CREATE TRIGGER payment_orders_no_delete BEFORE DELETE ON payment_orders
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- Every webhook we accept. provider_event_id is unique, so a replay changes nothing.
-- No payloads: only the fields we act on (no card data, no payer contact details).
CREATE TABLE payment_events (
    id                   bigserial PRIMARY KEY,
    provider             text NOT NULL,
    provider_event_id    text NOT NULL,
    event_type           text NOT NULL CHECK (length(event_type) <= 60),
    payment_order_id     uuid REFERENCES payment_orders(id),
    provider_payment_id  text,
    amount_paise         bigint,
    outcome              text NOT NULL CHECK (outcome IN ('applied', 'ignored', 'unmatched', 'refund_started')),
    received_at          timestamptz NOT NULL DEFAULT now(),
    UNIQUE (provider, provider_event_id)
);
CREATE TRIGGER payment_events_append_only BEFORE UPDATE OR DELETE ON payment_events
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

CREATE TABLE refunds (
    id                  uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    payment_order_id    uuid NOT NULL REFERENCES payment_orders(id),
    amount_paise        bigint NOT NULL CHECK (amount_paise > 0),
    reason              text NOT NULL CHECK (length(trim(reason)) >= 5),
    status              text NOT NULL DEFAULT 'requested'
                        CHECK (status IN ('requested', 'processing', 'processed', 'failed')),
    provider_refund_id  text UNIQUE,
    failure_code        text CHECK (failure_code ~ '^[a-z0-9_]{1,40}$'),
    created_by          uuid REFERENCES users(id),      -- NULL = automatic (e.g. booking no longer held)
    created_at          timestamptz NOT NULL DEFAULT now(),
    updated_at          timestamptz NOT NULL DEFAULT now()
);
-- Only full refunds in this phase, one per order.
CREATE UNIQUE INDEX one_refund_per_order ON refunds (payment_order_id) WHERE status <> 'failed';

-- Rent pay links sent by SMS/WhatsApp. The token is shown once; only its hash is stored.
CREATE TABLE payment_links (
    id                uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    token_hash        text NOT NULL UNIQUE CHECK (token_hash ~ '^[0-9a-f]{64}$'),
    stay_id           uuid NOT NULL REFERENCES stays(id),
    purpose           payment_purpose NOT NULL CHECK (purpose IN ('rent', 'deposit')),
    amount_paise      bigint NOT NULL CHECK (amount_paise >= 100),
    status            text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'paid', 'expired', 'cancelled')),
    payment_order_id  uuid REFERENCES payment_orders(id),
    expires_at        timestamptz NOT NULL,
    created_by        uuid REFERENCES users(id),
    created_at        timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON payment_links (stay_id, created_at DESC);

-- Ledger: gateway methods, and the order a payment came from.
ALTER TABLE ledger_entries DROP CONSTRAINT ledger_entries_method_check;
ALTER TABLE ledger_entries ADD CONSTRAINT ledger_entries_method_check
    CHECK (method IN ('upi', 'cash', 'bank', 'card', 'netbanking', 'wallet', 'other'));
ALTER TABLE ledger_entries ADD COLUMN payment_order_id uuid REFERENCES payment_orders(id);
CREATE UNIQUE INDEX one_ledger_payment_per_order ON ledger_entries (payment_order_id)
    WHERE payment_order_id IS NOT NULL AND entry_type <> 'reversal';

-- GST-ready seller details (optional until the operator registers).
ALTER TABLE operators
    ADD COLUMN legal_name text CHECK (length(legal_name) BETWEEN 2 AND 120),
    ADD COLUMN gstin      text CHECK (gstin ~ '^[0-9]{2}[A-Z]{5}[0-9]{4}[A-Z][1-9A-Z]Z[0-9A-Z]$');

-- Numbered documents: an invoice per rent charge, a receipt per payment received.
-- Numbers run per operator per financial year (April-March): INV/2026-27/000001.
CREATE TABLE document_counters (
    operator_id  uuid NOT NULL REFERENCES operators(id),
    kind         text NOT NULL CHECK (kind IN ('invoice', 'receipt')),
    fy           text NOT NULL CHECK (fy ~ '^[0-9]{4}-[0-9]{2}$'),
    last_number  integer NOT NULL DEFAULT 0,
    PRIMARY KEY (operator_id, kind, fy)
);

CREATE TABLE ledger_documents (
    ledger_entry_id  bigint PRIMARY KEY REFERENCES ledger_entries(id),
    operator_id      uuid NOT NULL REFERENCES operators(id),
    kind             text NOT NULL CHECK (kind IN ('invoice', 'receipt')),
    number           text NOT NULL,
    issued_at        timestamptz NOT NULL DEFAULT now(),
    -- GST snapshot at issue time (residential PG rent: SAC 996311; tax 0 until configured).
    seller_legal_name text,
    seller_gstin     text,
    sac_code         text NOT NULL DEFAULT '996311',
    taxable_paise    bigint NOT NULL CHECK (taxable_paise >= 0),
    tax_rate_bps     integer NOT NULL DEFAULT 0 CHECK (tax_rate_bps BETWEEN 0 AND 2800),
    tax_paise        bigint NOT NULL DEFAULT 0 CHECK (tax_paise >= 0),
    UNIQUE (operator_id, kind, number)
);
CREATE TRIGGER ledger_documents_append_only BEFORE UPDATE OR DELETE ON ledger_documents
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

CREATE FUNCTION financial_year(d date) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT CASE WHEN extract(month FROM d) >= 4
                THEN extract(year FROM d)::int || '-' || lpad(((extract(year FROM d)::int + 1) % 100)::text, 2, '0')
                ELSE (extract(year FROM d)::int - 1) || '-' || lpad((extract(year FROM d)::int % 100)::text, 2, '0')
           END
$$;

-- Issues the document in the same transaction as the ledger row, so numbers have no gaps.
CREATE FUNCTION issue_ledger_document() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_kind text;
    v_op   operators%ROWTYPE;
    v_fy   text := financial_year((now() AT TIME ZONE 'Asia/Kolkata')::date);
    v_n    integer;
BEGIN
    v_kind := CASE WHEN NEW.entry_type = 'rent_due' THEN 'invoice'
                   WHEN NEW.entry_type IN ('payment', 'deposit_received') THEN 'receipt' END;
    IF v_kind IS NULL THEN
        RETURN NEW;
    END IF;
    SELECT o.* INTO v_op FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
        JOIN properties p ON p.id = r.property_id JOIN operators o ON o.id = p.operator_id
        WHERE s.id = NEW.stay_id;
    INSERT INTO document_counters (operator_id, kind, fy, last_number) VALUES (v_op.id, v_kind, v_fy, 1)
        ON CONFLICT (operator_id, kind, fy) DO UPDATE SET last_number = document_counters.last_number + 1
        RETURNING last_number INTO v_n;
    INSERT INTO ledger_documents (ledger_entry_id, operator_id, kind, number, seller_legal_name, seller_gstin,
                                  taxable_paise)
    VALUES (NEW.id, v_op.id, v_kind,
            CASE v_kind WHEN 'invoice' THEN 'INV' ELSE 'RCT' END || '/' || v_fy || '/' || lpad(v_n::text, 6, '0'),
            coalesce(v_op.legal_name, v_op.name), v_op.gstin, NEW.amount_paise);
    RETURN NEW;
END $$;
CREATE TRIGGER ledger_entries_issue_document AFTER INSERT ON ledger_entries
    FOR EACH ROW EXECUTE FUNCTION issue_ledger_document();

-- Messages to residents (receipts, rent reminders) in the language chosen at move-in.
ALTER TABLE residents
    ADD COLUMN language text NOT NULL DEFAULT 'te' CHECK (language IN ('en', 'te'));
UPDATE residents r SET language = c.language
    FROM consent_challenges c WHERE c.id = r.consent_challenge_id AND c.language IN ('en', 'te');
