-- Monthly meter readings: electricity in Pending rent (docs/adr/0038).
--
-- In a property with metered electricity (migration 028), the owner or warden records each resident's meter reading
-- once a month. The database works out the units (this reading minus the previous one) and the amount (units x the
-- property's rate per unit, integer paise) and posts the charge to the rent ledger as an `electricity_due` row, so it
-- is part of Pending rent everywhere (stay_balances). The first reading of a stay is its starting reading: nothing
-- is charged. Readings never go down, one per stay and month, months in order. Both tables stay append-only: a wrong
-- reading is corrected by a new reading that names it (`corrects_id`, with a reason); its charge goes back as a
-- `reversal` ledger row and the corrected amount is charged anew. Only a stay's latest reading can be corrected (a
-- later month's units depend on it).
--
-- All migrations of a run share one transaction, and a new enum value can't be used in the transaction that adds it:
-- views and checks below compare `entry_type::text`, never the new value as an enum literal.

ALTER TYPE ledger_type ADD VALUE IF NOT EXISTS 'electricity_due';

ALTER TABLE ledger_entries ADD CONSTRAINT electricity_due_names_month
    CHECK (entry_type::text <> 'electricity_due' OR (period IS NOT NULL AND extract(day FROM period) = 1));

CREATE TABLE meter_readings (
    id               bigserial PRIMARY KEY,
    stay_id          uuid NOT NULL REFERENCES stays(id),
    month            date NOT NULL CHECK (extract(day FROM month) = 1),
    reading          bigint NOT NULL CHECK (reading >= 0 AND reading <= 99999999),
    -- Set by the trigger, never by the caller:
    previous_reading bigint,
    units            bigint,
    unit_paise       bigint CHECK (unit_paise > 0),
    amount_paise     bigint NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
    ledger_entry_id  bigint UNIQUE REFERENCES ledger_entries(id),
    corrects_id      bigint UNIQUE REFERENCES meter_readings(id),
    reason           text,
    created_by       uuid REFERENCES users(id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT meter_reading_first_or_charged CHECK (
        (previous_reading IS NULL AND units IS NULL AND unit_paise IS NULL AND amount_paise = 0)
        OR (previous_reading IS NOT NULL AND units = reading - previous_reading AND units >= 0
            AND unit_paise IS NOT NULL AND amount_paise = units * unit_paise)),
    CONSTRAINT meter_reading_charge_posted CHECK ((amount_paise > 0) = (ledger_entry_id IS NOT NULL)),
    CONSTRAINT meter_reading_correction_reason CHECK (
        corrects_id IS NULL OR length(trim(coalesce(reason, ''))) >= 5)
);
CREATE UNIQUE INDEX one_meter_reading_per_month ON meter_readings (stay_id, month) WHERE corrects_id IS NULL;
CREATE INDEX ON meter_readings (stay_id, month);

CREATE TRIGGER meter_readings_append_only BEFORE UPDATE OR DELETE ON meter_readings
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- Readings as they stand: not corrected by a later entry.
CREATE VIEW meter_readings_effective AS
SELECT m.* FROM meter_readings m
WHERE NOT EXISTS (SELECT 1 FROM meter_readings c WHERE c.corrects_id = m.id);

CREATE FUNCTION meter_reading_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_stay   record;
    v_old    meter_readings%ROWTYPE;
    v_prev   meter_readings%ROWTYPE;
    v_latest date;
    v_entry  bigint;
BEGIN
    -- One writer per stay at a time (the move-out and the rent job take the same row lock).
    SELECT s.move_in_date, s.move_out_date, p.electricity, p.electricity_unit_paise INTO v_stay
    FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
    JOIN properties p ON p.id = r.property_id
    WHERE s.id = NEW.stay_id FOR UPDATE OF s;
    IF v_stay.move_out_date IS NOT NULL THEN
        RAISE EXCEPTION 'the stay has moved out' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'meter_reading_stay_open';
    END IF;
    IF v_stay.electricity <> 'metered' OR v_stay.electricity_unit_paise IS NULL THEN
        RAISE EXCEPTION 'electricity is not metered here' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'meter_reading_needs_metered';
    END IF;
    IF NEW.month < date_trunc('month', v_stay.move_in_date)::date THEN
        RAISE EXCEPTION 'a reading before the move-in month' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'meter_reading_after_move_in';
    END IF;

    SELECT max(month) INTO v_latest FROM meter_readings_effective WHERE stay_id = NEW.stay_id;
    IF NEW.corrects_id IS NULL THEN
        IF v_latest IS NOT NULL AND NEW.month <= v_latest THEN
            RAISE EXCEPTION 'a reading for this month or a later one exists' USING ERRCODE = 'check_violation',
                CONSTRAINT = 'meter_reading_month_order';
        END IF;
    ELSE
        SELECT * INTO v_old FROM meter_readings WHERE id = NEW.corrects_id;
        IF v_old.stay_id IS DISTINCT FROM NEW.stay_id OR v_old.month <> NEW.month OR v_old.month <> v_latest
           OR EXISTS (SELECT 1 FROM meter_readings c WHERE c.corrects_id = v_old.id) THEN
            RAISE EXCEPTION 'only the latest reading can be corrected' USING ERRCODE = 'check_violation',
                CONSTRAINT = 'meter_reading_corrects_latest';
        END IF;
    END IF;

    SELECT * INTO v_prev FROM meter_readings_effective
    WHERE stay_id = NEW.stay_id AND month < NEW.month ORDER BY month DESC LIMIT 1;
    NEW.previous_reading := NULL;
    NEW.units := NULL;
    NEW.unit_paise := NULL;
    NEW.amount_paise := 0;
    NEW.ledger_entry_id := NULL;
    IF v_prev.id IS NOT NULL THEN
        IF NEW.reading < v_prev.reading THEN
            RAISE EXCEPTION 'a meter reading cannot go down' USING ERRCODE = 'check_violation',
                CONSTRAINT = 'meter_reading_decreased';
        END IF;
        NEW.previous_reading := v_prev.reading;
        NEW.units := NEW.reading - v_prev.reading;
        -- A correction keeps the month's rate; a new reading takes the property's rate now.
        NEW.unit_paise := coalesce(v_old.unit_paise, v_stay.electricity_unit_paise);
        NEW.amount_paise := NEW.units * NEW.unit_paise;
    END IF;

    -- The corrected reading's charge goes back (unless someone already reversed it in the ledger).
    IF v_old.ledger_entry_id IS NOT NULL
       AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_entry_id = v_old.ledger_entry_id) THEN
        INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, reason, reverses_entry_id, created_by)
        VALUES (NEW.stay_id, 'reversal', v_old.amount_paise, 'Meter reading corrected: ' || trim(NEW.reason),
                v_old.ledger_entry_id, NEW.created_by);
    END IF;
    IF NEW.amount_paise > 0 THEN
        INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by)
        VALUES (NEW.stay_id, 'electricity_due', NEW.amount_paise, NEW.month, NEW.created_by)
        RETURNING id INTO v_entry;
        NEW.ledger_entry_id := v_entry;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER meter_readings_rules BEFORE INSERT ON meter_readings
    FOR EACH ROW EXECUTE FUNCTION meter_reading_rules();

-- Pending rent now counts electricity charges with rent (same columns, same order: CREATE OR REPLACE).
CREATE OR REPLACE VIEW stay_balances AS
SELECT s.id AS stay_id,
       coalesce(sum(amount_paise) FILTER (WHERE entry_type::text IN ('rent_due', 'electricity_due')), 0)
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

-- The electricity still unpaid in each stay's Pending rent, one row per charge with its reading. Payments and waivers
-- are pooled (a payment is not tied to a charge) and settle the oldest charges first, by period then entry; so the
-- unpaid parts of all charges add up to Pending rent, and the rest of it is rent.
CREATE VIEW pending_electricity AS
WITH charges AS (
    SELECT e.id, e.stay_id, e.entry_type::text AS kind, e.amount_paise,
           sum(e.amount_paise) OVER (PARTITION BY e.stay_id ORDER BY e.period, e.id) AS upto
    FROM ledger_effective e WHERE e.entry_type::text IN ('rent_due', 'electricity_due')
), credits AS (
    SELECT stay_id, sum(amount_paise) AS paid FROM ledger_effective
    WHERE entry_type IN ('payment', 'adjustment') GROUP BY stay_id
)
SELECT c.stay_id, c.id AS ledger_entry_id, m.month, m.previous_reading, m.reading, m.units, m.unit_paise,
       c.amount_paise AS charged_paise,
       least(c.amount_paise, c.upto - coalesce(cr.paid, 0))::bigint AS unpaid_paise
FROM charges c
JOIN meter_readings m ON m.ledger_entry_id = c.id
LEFT JOIN credits cr ON cr.stay_id = c.stay_id
WHERE c.kind = 'electricity_due' AND c.upto - coalesce(cr.paid, 0) > 0;
