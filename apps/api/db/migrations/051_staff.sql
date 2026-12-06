-- Staff (docs/adr/0032 §2): the people who work at a property, their salary and advances as money-book entries,
-- and expenses that staff and wardens submit from the app for the owner to approve.

ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'claim_photo';

-- --- staff members ---------------------------------------------------------------------------------------------
-- A person on the payroll. App access is separate (role_grants, ADR 0013); a staff member may point at the user
-- who has a warden/staff grant. The phone is optional and only the owner sees it.
CREATE TABLE staff_members (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id   uuid NOT NULL REFERENCES operators(id),
    property_id   uuid NOT NULL REFERENCES properties(id),
    name          text NOT NULL CHECK (length(btrim(name)) BETWEEN 2 AND 80),
    job           text NOT NULL CHECK (job IN ('cook', 'cleaner', 'warden', 'security', 'other')),
    salary_paise  bigint NOT NULL CHECK (salary_paise BETWEEN 0 AND 10000000000),
    joined_on     date NOT NULL,
    phone         text CHECK (phone ~ '^\+91[6-9][0-9]{9}$'),
    user_id       uuid REFERENCES users(id),
    active        boolean NOT NULL DEFAULT true,
    created_by    uuid REFERENCES users(id),
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON staff_members (operator_id, property_id, active);

CREATE FUNCTION staff_members_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NOT EXISTS (SELECT 1 FROM properties WHERE id = NEW.property_id AND operator_id = NEW.operator_id) THEN
        RAISE EXCEPTION 'property is not this operator''s' USING ERRCODE = 'check_violation';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.operator_id <> OLD.operator_id) THEN
        RAISE EXCEPTION 'a staff member stays with their operator' USING ERRCODE = 'check_violation';
    END IF;
    NEW.updated_at := now();
    RETURN NEW;
END $$;
CREATE TRIGGER staff_members_check BEFORE INSERT OR UPDATE ON staff_members
    FOR EACH ROW EXECUTE FUNCTION staff_members_check();

-- --- expense claims ------------------------------------------------------------------------------------------
-- Spent by staff or a warden from their own pocket (or the petty cash they hold), waiting for the owner. Nothing
-- reaches the book until it is approved; approving writes a book_entries row pointing at the claim.
CREATE TABLE expense_claims (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    ref                text NOT NULL UNIQUE,
    operator_id        uuid NOT NULL REFERENCES operators(id),
    property_id        uuid NOT NULL REFERENCES properties(id),
    submitted_by       uuid NOT NULL REFERENCES users(id),
    amount_paise       bigint NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 10000000000),
    category_id        uuid NOT NULL REFERENCES book_categories(id),
    spent_on           date NOT NULL,
    vendor             text CHECK (length(vendor) <= 80),
    note               text CHECK (length(note) <= 300),
    receipt_upload_id  uuid UNIQUE REFERENCES uploads(id),
    status             text NOT NULL DEFAULT 'submitted' CHECK (status IN ('submitted', 'approved', 'rejected')),
    reason             text CHECK (length(btrim(reason)) BETWEEN 5 AND 300),
    decided_by         uuid REFERENCES users(id),
    decided_at         timestamptz,
    created_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT rejected_with_reason CHECK (status <> 'rejected' OR reason IS NOT NULL),
    CONSTRAINT decided CHECK ((status = 'submitted') = (decided_at IS NULL))
);
ALTER TABLE expense_claims ALTER COLUMN ref SET DEFAULT new_ref('EC', 'expense_claims');
CREATE INDEX ON expense_claims (operator_id, status, created_at DESC);
CREATE INDEX ON expense_claims (submitted_by, created_at DESC);

-- A claim is decided once; only status, reason and who/when change.
CREATE FUNCTION expense_claims_guard() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE c book_categories%ROWTYPE;
BEGIN
    IF TG_OP = 'INSERT' THEN
        SELECT * INTO c FROM book_categories WHERE id = NEW.category_id;
        IF c.direction <> 'out' OR (c.operator_id IS NOT NULL AND c.operator_id <> NEW.operator_id) THEN
            RAISE EXCEPTION 'category does not fit this claim' USING ERRCODE = 'check_violation';
        END IF;
        IF NOT EXISTS (SELECT 1 FROM properties WHERE id = NEW.property_id AND operator_id = NEW.operator_id) THEN
            RAISE EXCEPTION 'property is not this operator''s' USING ERRCODE = 'check_violation';
        END IF;
        IF NEW.status <> 'submitted' THEN
            RAISE EXCEPTION 'a claim starts submitted' USING ERRCODE = 'check_violation';
        END IF;
        RETURN NEW;
    END IF;
    IF TG_OP = 'DELETE' OR OLD.status <> 'submitted'
       OR (NEW.id, NEW.ref, NEW.operator_id, NEW.property_id, NEW.submitted_by, NEW.amount_paise, NEW.category_id,
           NEW.spent_on, NEW.vendor, NEW.note, NEW.receipt_upload_id, NEW.created_at)
          IS DISTINCT FROM
          (OLD.id, OLD.ref, OLD.operator_id, OLD.property_id, OLD.submitted_by, OLD.amount_paise, OLD.category_id,
           OLD.spent_on, OLD.vendor, OLD.note, OLD.receipt_upload_id, OLD.created_at) THEN
        RAISE EXCEPTION 'a claim is decided once and never changed' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER expense_claims_guard BEFORE INSERT OR UPDATE OR DELETE ON expense_claims
    FOR EACH ROW EXECUTE FUNCTION expense_claims_guard();

-- --- book entries: staff pay and approved claims ---------------------------------------------------------------
-- Salary and advances are entries tagged with the person and the kind; a salary entry may record how much of an
-- outstanding advance it recovered (held back from the salary). An approved claim's entry points at the claim.
ALTER TABLE book_entries
    ADD COLUMN staff_member_id  uuid REFERENCES staff_members(id),
    ADD COLUMN staff_kind       text CHECK (staff_kind IN ('salary', 'advance')),
    ADD COLUMN recovered_paise  bigint NOT NULL DEFAULT 0 CHECK (recovered_paise BETWEEN 0 AND 10000000000),
    ADD COLUMN claim_id         uuid UNIQUE REFERENCES expense_claims(id),
    ADD CONSTRAINT staff_tagged CHECK ((staff_member_id IS NULL) = (staff_kind IS NULL)),
    ADD CONSTRAINT recovered_on_salary CHECK (recovered_paise = 0 OR staff_kind = 'salary');

CREATE FUNCTION book_entries_staff_check() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.kind = 'reversal' THEN
        NEW.staff_member_id := NULL; NEW.staff_kind := NULL; NEW.recovered_paise := 0; NEW.claim_id := NULL;
        RETURN NEW;
    END IF;
    IF NEW.staff_member_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM staff_members WHERE id = NEW.staff_member_id AND operator_id = NEW.operator_id
                                      AND property_id = NEW.property_id) THEN
        RAISE EXCEPTION 'staff member is not at this property' USING ERRCODE = 'check_violation';
    END IF;
    IF NEW.claim_id IS NOT NULL AND NOT EXISTS (
        SELECT 1 FROM expense_claims WHERE id = NEW.claim_id AND operator_id = NEW.operator_id
                                       AND property_id = NEW.property_id AND amount_paise = NEW.amount_paise) THEN
        RAISE EXCEPTION 'claim does not match this entry' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER book_entries_staff_check BEFORE INSERT ON book_entries
    FOR EACH ROW EXECUTE FUNCTION book_entries_staff_check();

-- Advances outstanding per person: advances given minus what salaries recovered, entries that stand only.
CREATE VIEW staff_advances AS
SELECT m.id AS staff_member_id, m.operator_id, m.property_id,
       coalesce(sum(e.amount_paise) FILTER (WHERE e.staff_kind = 'advance'), 0)::bigint AS advances_paise,
       coalesce(sum(e.recovered_paise) FILTER (WHERE e.staff_kind = 'salary'), 0)::bigint AS recovered_paise,
       (coalesce(sum(e.amount_paise) FILTER (WHERE e.staff_kind = 'advance'), 0)
        - coalesce(sum(e.recovered_paise) FILTER (WHERE e.staff_kind = 'salary'), 0))::bigint AS outstanding_paise
FROM staff_members m
LEFT JOIN book_entries e ON e.staff_member_id = m.id AND e.kind = 'entry'
     AND NOT EXISTS (SELECT 1 FROM book_entries r WHERE r.reverses_id = e.id)
GROUP BY m.id, m.operator_id, m.property_id;

-- The book shows an approved claim's receipt photo on its entry (the photo stays the claim's upload).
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
  AND NOT EXISTS (SELECT 1 FROM ledger_entries x WHERE x.payment_order_id = po.id AND x.entry_type <> 'reversal');
