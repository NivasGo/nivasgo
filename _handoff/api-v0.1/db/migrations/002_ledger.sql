-- 002_ledger: append-only money ledger. Rows are never updated or deleted;
-- mistakes are corrected with a 'reversal' entry that points at the original.

CREATE TYPE ledger_type AS ENUM (
    'rent_due',            -- charge for a billing period
    'payment',             -- tenant paid rent (UPI/cash)
    'deposit_received',    -- security deposit collected
    'deposit_deduction',   -- part of deposit kept, MUST have a reason
    'deposit_refund',      -- deposit returned to tenant
    'adjustment',          -- discount/waiver on rent (reduces dues)
    'reversal'             -- cancels another entry
);

CREATE TABLE ledger_entries (
    id                 bigserial PRIMARY KEY,
    stay_id            uuid NOT NULL REFERENCES stays(id),
    entry_type         ledger_type NOT NULL,
    amount_paise       bigint NOT NULL CHECK (amount_paise > 0),
    period             date,                    -- first day of month, rent_due only
    method             text CHECK (method IN ('upi', 'cash', 'bank', 'card')),
    external_ref       text UNIQUE,             -- UPI txn id / gateway id => idempotency
    reason             text,
    evidence_url       text,                    -- photo of damage etc.
    reverses_entry_id  bigint UNIQUE REFERENCES ledger_entries(id),
    created_by         uuid REFERENCES app_users(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    CHECK (entry_type <> 'rent_due' OR (period IS NOT NULL AND extract(day FROM period) = 1)),
    CHECK (entry_type <> 'deposit_deduction' OR length(trim(coalesce(reason, ''))) >= 5),
    CHECK (entry_type <> 'reversal' OR reverses_entry_id IS NOT NULL),
    CHECK (entry_type = 'reversal' OR reverses_entry_id IS NULL)
);
CREATE UNIQUE INDEX one_rent_charge_per_period ON ledger_entries (stay_id, period)
    WHERE entry_type = 'rent_due';
CREATE INDEX ON ledger_entries (stay_id);

CREATE FUNCTION forbid_ledger_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'ledger_entries is append-only; post a reversal instead'
        USING ERRCODE = 'restrict_violation';
END $$;

CREATE TRIGGER ledger_append_only
    BEFORE UPDATE OR DELETE ON ledger_entries
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- Effective entries = not reversed and not themselves reversals.
CREATE VIEW ledger_effective AS
SELECT e.* FROM ledger_entries e
WHERE e.entry_type <> 'reversal'
  AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_entry_id = e.id);

CREATE VIEW stay_balances AS
SELECT s.id AS stay_id,
       coalesce(sum(amount_paise) FILTER (WHERE entry_type = 'rent_due'), 0)
     - coalesce(sum(amount_paise) FILTER (WHERE entry_type IN ('payment', 'adjustment')), 0)
         AS rent_outstanding_paise,
       coalesce(sum(amount_paise) FILTER (WHERE entry_type = 'deposit_received'), 0)
     - coalesce(sum(amount_paise) FILTER (WHERE entry_type IN ('deposit_deduction', 'deposit_refund')), 0)
         AS deposit_held_paise,
       coalesce(sum(amount_paise) FILTER (WHERE entry_type = 'deposit_deduction'), 0)
         AS deposit_deducted_paise
FROM stays s
LEFT JOIN ledger_effective e ON e.stay_id = s.id
GROUP BY s.id;
