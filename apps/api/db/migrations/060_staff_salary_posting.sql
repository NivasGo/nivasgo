-- Monthly salary posting per staff member (daily-ops follow-ups 2026-12-08; docs/adr/0032 §2). Off by default.
-- When the owner turns it on, a recurring expense in the salaries category (book_recurring) carries the person; the
-- worker posts it as a bill to pay on the chosen day of the month, like any other recurring expense. It is never
-- paid on its own: paying the bill writes the salary entry tagged with the person (staff_kind 'salary').

ALTER TABLE book_recurring ADD COLUMN staff_member_id uuid REFERENCES staff_members(id);

-- One salary posting per person (turning it off pauses the row; turning it on again reuses it).
CREATE UNIQUE INDEX book_recurring_one_salary ON book_recurring (staff_member_id) WHERE staff_member_id IS NOT NULL;

-- A salary posting is monthly, in the salaries category, and for a person at the same property and operator.
CREATE FUNCTION book_recurring_staff_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.staff_member_id IS NULL THEN
        IF TG_OP = 'UPDATE' AND OLD.staff_member_id IS NOT NULL THEN
            RAISE EXCEPTION 'a salary posting stays with its person' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'UPDATE' AND OLD.staff_member_id IS DISTINCT FROM NEW.staff_member_id THEN
        RAISE EXCEPTION 'a salary posting stays with its person' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM staff_members WHERE id = NEW.staff_member_id AND operator_id = NEW.operator_id
                                                  AND property_id = NEW.property_id) THEN
        RAISE EXCEPTION 'staff member is not at this property' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.frequency <> 'monthly' OR NOT EXISTS (
        SELECT 1 FROM book_categories WHERE id = NEW.category_id AND operator_id IS NULL AND key = 'salaries') THEN
        RAISE EXCEPTION 'a salary posting is monthly, in salaries' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER book_recurring_staff_check BEFORE INSERT OR UPDATE ON book_recurring
    FOR EACH ROW EXECUTE FUNCTION book_recurring_staff_check();
