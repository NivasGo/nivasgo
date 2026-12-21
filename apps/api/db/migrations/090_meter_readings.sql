-- Monthly meter readings: electricity in Pending rent (docs/adr/0038).
--
-- In a property with metered electricity (migration 028), the owner or warden reads each meter once a month. A meter
-- is a ROOM's (the default: one meter per room, its bill split among the room's residents) or a resident's own (a
-- stay's). The database works out the units (this reading minus the previous one of the same meter) and the amount
-- (units x the property's rate per unit, integer paise), splits a room's amount among the residents by the days each
-- was present in the period (previous reading day to this reading day), and posts each share to the rent ledger as an
-- `electricity_due` row, so it is part of Pending rent everywhere (stay_balances).
--
-- - The first reading of a meter is its starting reading: nothing is charged.
-- - Readings never go down; one reading per meter and month; months only move forward.
-- - A period is [previous read_on, read_on). A resident is present from the move-in day through the move-out day,
--   and in the room split only until their own meter's starting reading (from then their own meter charges them).
-- - Shares: floor(amount x days / all days). The paise left over go to the resident with the most days (ties: the
--   earliest move-in, then the stay id), so the shares add up to the amount exactly. Nobody present: nothing charged.
-- - Corrections never edit: a new reading names the one it corrects, with a reason. Its charges go back as `reversal`
--   ledger rows and the corrected amount is split and charged anew. Only a meter's latest reading can be corrected.
--
-- All migrations of a run share one transaction, and a new enum value can't be used in the transaction that adds it:
-- views and checks below compare `entry_type::text`, never the new value as an enum literal.

ALTER TYPE ledger_type ADD VALUE IF NOT EXISTS 'electricity_due';

ALTER TABLE ledger_entries ADD CONSTRAINT electricity_due_names_month
    CHECK (entry_type::text <> 'electricity_due' OR (period IS NOT NULL AND extract(day FROM period) = 1));

CREATE TABLE meter_readings (
    id               bigserial PRIMARY KEY,
    room_id          uuid REFERENCES rooms(id),
    stay_id          uuid REFERENCES stays(id),
    read_on          date NOT NULL,
    month            date NOT NULL GENERATED ALWAYS AS (date_trunc('month', read_on::timestamp)::date) STORED,
    meter            text NOT NULL GENERATED ALWAYS AS (coalesce('room:' || room_id::text, 'stay:' || stay_id::text))
                         STORED,
    reading          bigint NOT NULL CHECK (reading >= 0 AND reading <= 99999999),
    -- Set by the trigger, never by the caller:
    previous_reading bigint,
    previous_read_on date,
    units            bigint,
    unit_paise       bigint CHECK (unit_paise > 0),
    amount_paise     bigint NOT NULL DEFAULT 0 CHECK (amount_paise >= 0),
    corrects_id      bigint UNIQUE REFERENCES meter_readings(id),
    reason           text,
    created_by       uuid REFERENCES users(id),
    created_at       timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT meter_reading_one_meter CHECK ((room_id IS NULL) <> (stay_id IS NULL)),
    CONSTRAINT meter_reading_first_or_charged CHECK (
        (previous_reading IS NULL AND previous_read_on IS NULL AND units IS NULL AND unit_paise IS NULL
         AND amount_paise = 0)
        OR (previous_reading IS NOT NULL AND previous_read_on < read_on AND units = reading - previous_reading
            AND units >= 0 AND unit_paise IS NOT NULL AND amount_paise = units * unit_paise)),
    CONSTRAINT meter_reading_correction_reason CHECK (
        corrects_id IS NULL OR length(trim(coalesce(reason, ''))) >= 5)
);
CREATE UNIQUE INDEX one_meter_reading_per_month ON meter_readings (meter, month) WHERE corrects_id IS NULL;
CREATE INDEX ON meter_readings (room_id, month);
CREATE INDEX ON meter_readings (stay_id, month);

-- Who pays what of a reading: one row per resident (a room's split, or the one resident of an own meter).
CREATE TABLE meter_charges (
    reading_id      bigint NOT NULL REFERENCES meter_readings(id),
    stay_id         uuid NOT NULL REFERENCES stays(id),
    days            integer NOT NULL CHECK (days > 0),
    amount_paise    bigint NOT NULL CHECK (amount_paise >= 0),
    ledger_entry_id bigint UNIQUE REFERENCES ledger_entries(id),
    PRIMARY KEY (reading_id, stay_id),
    CONSTRAINT meter_charge_posted CHECK ((amount_paise > 0) = (ledger_entry_id IS NOT NULL))
);
CREATE INDEX ON meter_charges (stay_id);

CREATE TRIGGER meter_readings_append_only BEFORE UPDATE OR DELETE ON meter_readings
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();
CREATE TRIGGER meter_charges_append_only BEFORE UPDATE OR DELETE ON meter_charges
    FOR EACH ROW EXECUTE FUNCTION forbid_ledger_mutation();

-- Readings as they stand: not corrected by a later entry.
CREATE VIEW meter_readings_effective AS
SELECT m.* FROM meter_readings m
WHERE NOT EXISTS (SELECT 1 FROM meter_readings c WHERE c.corrects_id = m.id);

-- The day a resident's own meter started (its first reading as it stands): from then they leave the room split.
CREATE VIEW own_meter_start AS
SELECT stay_id, min(read_on) AS started_on FROM meter_readings_effective WHERE stay_id IS NOT NULL GROUP BY stay_id;

CREATE FUNCTION meter_reading_rules() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_terms  record;
    v_old    meter_readings%ROWTYPE;
    v_prev   meter_readings%ROWTYPE;
    v_latest date;
    v_month  date := date_trunc('month', NEW.read_on::timestamp)::date;
    v_meter  text := coalesce('room:' || NEW.room_id::text, 'stay:' || NEW.stay_id::text);
BEGIN
    -- One writer per meter at a time (a stay meter also locks out the move-out and the rent job on that stay).
    IF NEW.stay_id IS NOT NULL THEN
        SELECT s.move_in_date, s.move_out_date, p.electricity, p.electricity_unit_paise INTO v_terms
        FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
        JOIN properties p ON p.id = r.property_id
        WHERE s.id = NEW.stay_id FOR UPDATE OF s;
        IF v_terms.move_out_date IS NOT NULL THEN
            RAISE EXCEPTION 'the stay has moved out' USING ERRCODE = 'check_violation',
                CONSTRAINT = 'meter_reading_stay_open';
        END IF;
        IF NEW.read_on < v_terms.move_in_date THEN
            RAISE EXCEPTION 'a reading before the move-in' USING ERRCODE = 'check_violation',
                CONSTRAINT = 'meter_reading_after_move_in';
        END IF;
    ELSE
        SELECT p.electricity, p.electricity_unit_paise INTO v_terms
        FROM rooms r JOIN properties p ON p.id = r.property_id WHERE r.id = NEW.room_id FOR UPDATE OF r;
    END IF;
    IF v_terms.electricity IS DISTINCT FROM 'metered' OR v_terms.electricity_unit_paise IS NULL THEN
        RAISE EXCEPTION 'electricity is not metered here' USING ERRCODE = 'check_violation',
            CONSTRAINT = 'meter_reading_needs_metered';
    END IF;

    SELECT max(month) INTO v_latest FROM meter_readings_effective WHERE meter = v_meter;
    IF NEW.corrects_id IS NULL THEN
        IF v_latest IS NOT NULL AND v_month <= v_latest THEN
            RAISE EXCEPTION 'a reading for this month or a later one exists' USING ERRCODE = 'check_violation',
                CONSTRAINT = 'meter_reading_month_order';
        END IF;
    ELSE
        SELECT * INTO v_old FROM meter_readings WHERE id = NEW.corrects_id;
        IF v_old.meter IS DISTINCT FROM v_meter OR v_old.month <> v_latest OR v_month <> v_old.month
           OR EXISTS (SELECT 1 FROM meter_readings c WHERE c.corrects_id = v_old.id) THEN
            RAISE EXCEPTION 'only the latest reading can be corrected' USING ERRCODE = 'check_violation',
                CONSTRAINT = 'meter_reading_corrects_latest';
        END IF;
    END IF;

    SELECT * INTO v_prev FROM meter_readings_effective
    WHERE meter = v_meter AND month < v_month ORDER BY month DESC LIMIT 1;
    NEW.previous_reading := NULL;
    NEW.previous_read_on := NULL;
    NEW.units := NULL;
    NEW.unit_paise := NULL;
    NEW.amount_paise := 0;
    IF v_prev.id IS NOT NULL THEN
        IF NEW.reading < v_prev.reading THEN
            RAISE EXCEPTION 'a meter reading cannot go down' USING ERRCODE = 'check_violation',
                CONSTRAINT = 'meter_reading_decreased';
        END IF;
        NEW.previous_reading := v_prev.reading;
        NEW.previous_read_on := v_prev.read_on;
        NEW.units := NEW.reading - v_prev.reading;
        -- A correction keeps the month's rate; a new reading takes the property's rate now.
        NEW.unit_paise := coalesce(v_old.unit_paise, v_terms.electricity_unit_paise);
        NEW.amount_paise := NEW.units * NEW.unit_paise;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER meter_readings_rules BEFORE INSERT ON meter_readings
    FOR EACH ROW EXECUTE FUNCTION meter_reading_rules();

-- After the row exists: take back the corrected reading's charges, then split and post this one's.
CREATE FUNCTION meter_reading_charges() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_c     record;
    v_entry bigint;
BEGIN
    IF NEW.corrects_id IS NOT NULL THEN
        INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, reason, reverses_entry_id, created_by)
        SELECT mc.stay_id, 'reversal', mc.amount_paise, 'Meter reading corrected: ' || trim(NEW.reason),
               mc.ledger_entry_id, NEW.created_by
        FROM meter_charges mc
        WHERE mc.reading_id = NEW.corrects_id AND mc.ledger_entry_id IS NOT NULL
          AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_entry_id = mc.ledger_entry_id);
    END IF;
    IF NEW.previous_read_on IS NULL THEN
        RETURN NULL;  -- a starting reading
    END IF;

    FOR v_c IN
        WITH present AS (
            -- Days present in [previous_read_on, read_on): move-in day through move-out day; in a room, only until
            -- the resident's own meter started.
            SELECT s.id AS stay_id, s.move_in_date,
                   (least(NEW.read_on, coalesce(s.move_out_date + 1, NEW.read_on),
                          CASE WHEN NEW.room_id IS NOT NULL THEN coalesce(o.started_on, NEW.read_on)
                               ELSE NEW.read_on END)
                    - greatest(NEW.previous_read_on, s.move_in_date)) AS days
            FROM stays s JOIN beds b ON b.id = s.bed_id
            LEFT JOIN own_meter_start o ON o.stay_id = s.id
            WHERE (NEW.stay_id IS NOT NULL AND s.id = NEW.stay_id)
               OR (NEW.room_id IS NOT NULL AND b.room_id = NEW.room_id)
        ), shares AS (
            SELECT p.stay_id, p.days,
                   (NEW.amount_paise * p.days) / sum(p.days) OVER () AS base,  -- bigint division: floor
                   row_number() OVER (ORDER BY p.days DESC, p.move_in_date, p.stay_id) AS rank
            FROM present p WHERE p.days > 0
        )
        -- The paise left over go to the resident with the most days (ties: earliest move-in, then stay id).
        SELECT stay_id, days::integer AS days,
               base + CASE WHEN rank = 1 THEN NEW.amount_paise - sum(base) OVER () ELSE 0 END AS amount
        FROM shares ORDER BY stay_id
    LOOP
        v_entry := NULL;
        IF v_c.amount > 0 THEN
            INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by)
            VALUES (v_c.stay_id, 'electricity_due', v_c.amount, NEW.month, NEW.created_by)
            RETURNING id INTO v_entry;
        END IF;
        INSERT INTO meter_charges (reading_id, stay_id, days, amount_paise, ledger_entry_id)
        VALUES (NEW.id, v_c.stay_id, v_c.days, v_c.amount, v_entry);
    END LOOP;
    RETURN NULL;  -- nobody present: no rows, nothing charged
END $$;

CREATE TRIGGER meter_readings_charges AFTER INSERT ON meter_readings
    FOR EACH ROW EXECUTE FUNCTION meter_reading_charges();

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

-- The electricity still unpaid in each stay's Pending rent, one row per charge with its reading and share. Payments
-- and waivers are pooled (a payment is not tied to a charge) and settle the oldest charges first, by period then
-- entry; so the unpaid parts of all charges add up to Pending rent, and the rest of it is rent.
CREATE VIEW pending_electricity AS
WITH charges AS (
    SELECT e.id, e.stay_id, e.entry_type::text AS kind, e.amount_paise,
           sum(e.amount_paise) OVER (PARTITION BY e.stay_id ORDER BY e.period, e.id) AS upto
    FROM ledger_effective e WHERE e.entry_type::text IN ('rent_due', 'electricity_due')
), credits AS (
    SELECT stay_id, sum(amount_paise) AS paid FROM ledger_effective
    WHERE entry_type IN ('payment', 'adjustment') GROUP BY stay_id
)
SELECT c.stay_id, c.id AS ledger_entry_id, m.month, m.room_id IS NOT NULL AS shared, m.previous_read_on, m.read_on,
       m.previous_reading, m.reading, m.units, m.unit_paise, m.amount_paise AS meter_paise, mc.days,
       (SELECT sum(x.days) FROM meter_charges x WHERE x.reading_id = m.id)::integer AS all_days,
       c.amount_paise AS charged_paise,
       least(c.amount_paise, c.upto - coalesce(cr.paid, 0))::bigint AS unpaid_paise
FROM charges c
JOIN meter_charges mc ON mc.ledger_entry_id = c.id
JOIN meter_readings m ON m.id = mc.reading_id
LEFT JOIN credits cr ON cr.stay_id = c.stay_id
WHERE c.kind = 'electricity_due' AND c.upto - coalesce(cr.paid, 0) > 0;
