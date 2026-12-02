-- 016: production guards.
--   * public_location (ADR 0016): a small correction of the real location (≤ 100 m) keeps the
--     public point, so repeated edits cannot be averaged to find the property. It is re-fuzzed
--     when the location moves further, or when keeping it would put it nearer than 150 m or
--     further than 450 m from the new real point.
--   * refund_attempts: written and committed BEFORE a refund is sent to the gateway, outside the
--     request's transaction. If that transaction rolls back after the gateway refunded, the open
--     attempt tells reconciliation to look the refund up at the gateway and record it (ADR 0019).
--   * simulated_gateway_refunds: the simulated gateway's own memory of refunds it made (dev and
--     tests only; the simulated adapter is refused in production and, unless allowed, staging).

CREATE OR REPLACE FUNCTION properties_fuzz_location() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.location IS NULL THEN
        NEW.public_location := NULL;
    ELSIF TG_OP = 'INSERT' OR NEW.public_location IS NULL OR OLD.public_location IS NULL
          OR (NEW.location IS DISTINCT FROM OLD.location
              AND NOT (ST_DWithin(OLD.location, NEW.location, 100)
                       AND ST_DWithin(NEW.location, OLD.public_location, 450)
                       AND NOT ST_DWithin(NEW.location, OLD.public_location, 150))) THEN
        NEW.public_location := ST_Project(NEW.location, 150 + random() * 250, random() * 2 * pi())::geography;
    ELSE
        NEW.public_location := OLD.public_location;  -- unchanged or a small correction; never set by hand
    END IF;
    RETURN NEW;
END $$;

CREATE TABLE refund_attempts (
    refund_ref        text PRIMARY KEY CHECK (refund_ref ~ '^rf_[0-9a-f]{24}$'),
    payment_order_id  uuid NOT NULL,  -- no FK: written beside a transaction that holds the order FOR UPDATE
    attempted_at      timestamptz NOT NULL DEFAULT now(),
    resolved_at       timestamptz,
    outcome           text CHECK (outcome ~ '^[a-z_]{1,40}$')
);
CREATE INDEX refund_attempts_open ON refund_attempts (attempted_at) WHERE resolved_at IS NULL;

CREATE TABLE simulated_gateway_refunds (
    provider_refund_id   text PRIMARY KEY,
    provider_payment_id  text NOT NULL,
    refund_ref           text NOT NULL UNIQUE,
    amount_paise         bigint NOT NULL CHECK (amount_paise > 0),
    created_at           timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX simulated_gateway_refunds_payment ON simulated_gateway_refunds (provider_payment_id);
