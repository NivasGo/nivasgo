-- Rent falls due on each resident's rent day (docs/adr/0035). The owner chooses once, for the operator, how rent days
-- are set: the resident's move-in day of the month (the default) or one fixed date, 1–28. Each stay keeps the rent
-- day it moved in with, so changing the setting later never moves an existing resident's rent day (no gap and no
-- double charge in the month of a change).
--
-- Existing data keeps its meaning: operators who already raised rent did it by calendar month, so they keep the 1st
-- (fixed, day 1), and every stay already in the table gets rent day 1 (rent for a calendar month, as before).

-- `rent_auto_from`: the daily job raises only charges due on or after this day, so the first deploy never back-charges
-- (or texts) residents for a period that had already started; existing operators get today, new ones their creation.
ALTER TABLE operators
    ADD COLUMN rent_auto_from date NOT NULL DEFAULT (now() AT TIME ZONE 'Asia/Kolkata')::date,
    ADD COLUMN rent_day_mode text NOT NULL DEFAULT 'move_in_day' CHECK (rent_day_mode IN ('move_in_day', 'fixed')),
    ADD COLUMN rent_fixed_day smallint CHECK (rent_fixed_day BETWEEN 1 AND 28),
    ADD CONSTRAINT rent_fixed_day_with_mode CHECK ((rent_day_mode = 'fixed') = (rent_fixed_day IS NOT NULL));

UPDATE operators o SET rent_day_mode = 'fixed', rent_fixed_day = 1
WHERE EXISTS (SELECT 1 FROM ledger_entries e JOIN stays s ON s.id = e.stay_id JOIN beds b ON b.id = s.bed_id
              JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
              WHERE p.operator_id = o.id AND e.entry_type = 'rent_due');

-- 1–31: the day of the month rent falls due; in a shorter month, its last day.
ALTER TABLE stays ADD COLUMN rent_day smallint CHECK (rent_day BETWEEN 1 AND 31);
UPDATE stays SET rent_day = 1;

CREATE OR REPLACE FUNCTION stays_set_rent_day() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE
    v_mode text;
    v_day  smallint;
BEGIN
    IF NEW.rent_day IS NULL THEN
        SELECT o.rent_day_mode, o.rent_fixed_day INTO v_mode, v_day
        FROM beds b JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
        JOIN operators o ON o.id = p.operator_id WHERE b.id = NEW.bed_id;
        NEW.rent_day := CASE WHEN v_mode = 'fixed' THEN v_day ELSE extract(day FROM NEW.move_in_date)::smallint END;
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER stays_set_rent_day BEFORE INSERT ON stays FOR EACH ROW EXECUTE FUNCTION stays_set_rent_day();

-- A stay's rent day never changes after move-in.
CREATE OR REPLACE FUNCTION stays_rent_day_fixed() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.rent_day IS DISTINCT FROM OLD.rent_day THEN
        RAISE EXCEPTION 'a stay''s rent day is set at move-in' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;

CREATE TRIGGER stays_rent_day_fixed BEFORE UPDATE OF rent_day ON stays FOR EACH ROW
    EXECUTE FUNCTION stays_rent_day_fixed();

ALTER TABLE stays ALTER COLUMN rent_day SET NOT NULL;

-- The day a rent charge falls due: the period's rent day (the month's last day when shorter), or the move-in day for
-- a first period that started before it. Tasks ("rent overdue") count their grace days from here, not from `period`.
CREATE OR REPLACE FUNCTION rent_due_date(p_period date, p_rent_day smallint, p_move_in date) RETURNS date
LANGUAGE sql IMMUTABLE AS $$
    SELECT greatest(make_date(extract(year FROM p_period)::int, extract(month FROM p_period)::int,
                              least(p_rent_day::int, extract(day FROM p_period + interval '1 month' - interval '1 day')::int)),
                    p_move_in)
$$;
