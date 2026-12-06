-- Money book (docs/adr/0032 §1): the owner's own book of what came in and went out, per property, with cash and
-- bank balances, a daily cash count, recurring expenses that fall due, categories, and reports.
--
-- Money is integer paise. Rent and deposits are NEVER copied here: the `money_book` view reads them from the rent
-- ledger (ledger_effective) and gateway booking amounts from payment_orders, and links each row to its receipt or
-- PY- reference. They are corrected only where they were recorded. Entries, openings and cash counts are
-- append-only; a mistake in the book is undone with a reversal (with a reason) that points at the entry.

-- Receipt photos: private bucket, EXIF stripped and re-encoded by app/photos.py, read only through /v1/files.
ALTER TYPE upload_purpose ADD VALUE IF NOT EXISTS 'receipt_photo';

-- --- categories ----------------------------------------------------------------------------------------------
-- Built-ins (operator_id NULL) have a key; their words are in @nivasgo/i18n (book.cat.<key>). An owner's own
-- category has the name they typed, shown as typed. Owners hide their own; nobody deletes one that was used
-- (the foreign keys from entries and recurring items refuse it).
CREATE TABLE book_categories (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id  uuid REFERENCES operators(id),
    key          text CHECK (key ~ '^[a-z][a-z_]{1,29}$'),
    name         text CHECK (length(trim(name)) BETWEEN 2 AND 40),
    direction    text NOT NULL CHECK (direction IN ('in', 'out')),
    sort         int NOT NULL DEFAULT 500,
    hidden       boolean NOT NULL DEFAULT false,
    created_by   uuid REFERENCES users(id),
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT builtin_or_owned CHECK (
        (operator_id IS NULL AND key IS NOT NULL AND name IS NULL AND NOT hidden)
        OR (operator_id IS NOT NULL AND key IS NULL AND name IS NOT NULL))
);
CREATE UNIQUE INDEX book_categories_builtin ON book_categories (key) WHERE operator_id IS NULL;
CREATE UNIQUE INDEX book_categories_owned ON book_categories (operator_id, direction, lower(trim(name)))
    WHERE operator_id IS NOT NULL;

-- The built-in list, in one place (the migration and the tests' clean database both call it).
CREATE FUNCTION book_builtin_categories() RETURNS void LANGUAGE sql AS $$
    INSERT INTO book_categories (key, direction, sort) VALUES
        ('groceries', 'out', 10), ('electricity', 'out', 20), ('water', 'out', 30), ('internet', 'out', 40),
        ('gas', 'out', 50), ('salaries', 'out', 60), ('repairs', 'out', 70), ('cleaning', 'out', 80),
        ('lease', 'out', 90), ('taxes', 'out', 100), ('other_out', 'out', 990),
        ('laundry', 'in', 10), ('extra_electricity', 'in', 20), ('parking', 'in', 30), ('guest_food', 'in', 40),
        ('other_in', 'in', 990)
    ON CONFLICT DO NOTHING
$$;
SELECT book_builtin_categories();

-- A built-in category never changes; an owner's may only be hidden or shown again.
CREATE FUNCTION book_categories_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF OLD.operator_id IS NULL THEN
        RAISE EXCEPTION 'built-in categories do not change' USING ERRCODE = 'restrict_violation';
    END IF;
    IF TG_OP = 'UPDATE' AND (NEW.operator_id, NEW.key, NEW.name, NEW.direction)
                            IS DISTINCT FROM (OLD.operator_id, OLD.key, OLD.name, OLD.direction) THEN
        RAISE EXCEPTION 'a category is only hidden or shown' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN CASE TG_OP WHEN 'DELETE' THEN OLD ELSE NEW END;
END $$;
CREATE TRIGGER book_categories_guard BEFORE UPDATE OR DELETE ON book_categories
    FOR EACH ROW EXECUTE FUNCTION book_categories_guard();

-- --- recurring expenses and their bills -------------------------------------------------------------------------
CREATE TABLE book_recurring (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id   uuid NOT NULL REFERENCES operators(id),
    property_id   uuid NOT NULL REFERENCES properties(id),
    category_id   uuid NOT NULL REFERENCES book_categories(id),
    amount_paise  bigint NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 10000000000),
    method        text NOT NULL CHECK (method IN ('cash', 'upi', 'bank', 'card')),
    vendor        text CHECK (length(trim(vendor)) BETWEEN 1 AND 80),
    note          text CHECK (length(note) <= 300),
    frequency     text NOT NULL CHECK (frequency IN ('monthly', 'weekly')),
    day_of_month  int CHECK (day_of_month BETWEEN 1 AND 31),     -- 29-31: the month's last day when shorter
    weekday       int CHECK (weekday BETWEEN 1 AND 7),            -- ISO: 1 = Monday
    starts_on     date NOT NULL,
    active        boolean NOT NULL DEFAULT true,
    created_by    uuid REFERENCES users(id),
    created_at    timestamptz NOT NULL DEFAULT now(),
    updated_at    timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT one_schedule CHECK (
        (frequency = 'monthly' AND day_of_month IS NOT NULL AND weekday IS NULL)
        OR (frequency = 'weekly' AND weekday IS NOT NULL AND day_of_month IS NULL))
);
CREATE INDEX ON book_recurring (property_id) WHERE active;

-- A due is a to-pay item, not money: only the entry written when it is paid moves a balance.
CREATE TABLE book_bills (
    id             uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    recurring_id   uuid NOT NULL REFERENCES book_recurring(id),
    operator_id    uuid NOT NULL REFERENCES operators(id),
    property_id    uuid NOT NULL REFERENCES properties(id),
    due_on         date NOT NULL,
    amount_paise   bigint NOT NULL CHECK (amount_paise > 0),
    status         text NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'paid', 'skipped')),
    skip_reason    text CHECK (skip_reason IS NULL OR length(trim(skip_reason)) BETWEEN 5 AND 300),
    done_by        uuid REFERENCES users(id),
    done_at        timestamptz,
    created_at     timestamptz NOT NULL DEFAULT now(),
    UNIQUE (recurring_id, due_on),
    CONSTRAINT skip_has_reason CHECK ((status = 'skipped') = (skip_reason IS NOT NULL)),
    CONSTRAINT done_recorded CHECK ((status = 'due') = (done_at IS NULL))
);
CREATE INDEX ON book_bills (property_id, status, due_on);

-- A due moves once: due -> paid or due -> skipped. Nothing else about it changes.
CREATE FUNCTION book_bills_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.status <> 'due' OR NEW.status = 'due'
       OR (NEW.recurring_id, NEW.operator_id, NEW.property_id, NEW.due_on, NEW.amount_paise)
          IS DISTINCT FROM (OLD.recurring_id, OLD.operator_id, OLD.property_id, OLD.due_on, OLD.amount_paise) THEN
        RAISE EXCEPTION 'a bill only moves once, from due to paid or skipped' USING ERRCODE = 'restrict_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER book_bills_guard BEFORE UPDATE OR DELETE ON book_bills FOR EACH ROW EXECUTE FUNCTION book_bills_guard();

-- --- entries (append-only) -----------------------------------------------------------------------------------
CREATE TABLE book_entries (
    id                 uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id        uuid NOT NULL REFERENCES operators(id),
    property_id        uuid NOT NULL REFERENCES properties(id),
    kind               text NOT NULL DEFAULT 'entry' CHECK (kind IN ('entry', 'reversal')),
    direction          text NOT NULL CHECK (direction IN ('in', 'out')),
    amount_paise       bigint NOT NULL CHECK (amount_paise > 0 AND amount_paise <= 10000000000),
    method             text NOT NULL CHECK (method IN ('cash', 'upi', 'bank', 'card')),
    category_id        uuid NOT NULL REFERENCES book_categories(id),
    entry_date         date NOT NULL,                                   -- the IST day it happened
    vendor             text CHECK (length(trim(vendor)) BETWEEN 1 AND 80),
    note               text CHECK (length(note) <= 500),
    receipt_upload_id  uuid UNIQUE REFERENCES uploads(id),
    bill_id             uuid REFERENCES book_bills(id),
    reverses_id        uuid UNIQUE REFERENCES book_entries(id),         -- a reversal, once per entry
    reason             text,
    created_by         uuid REFERENCES users(id),
    created_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT reversal_points_back CHECK ((kind = 'reversal') = (reverses_id IS NOT NULL)),
    CONSTRAINT reversal_has_reason CHECK (kind <> 'reversal' OR length(trim(coalesce(reason, ''))) >= 5)
);
CREATE INDEX ON book_entries (property_id, entry_date);
CREATE INDEX ON book_entries (operator_id, entry_date);
CREATE UNIQUE INDEX one_payment_per_bill ON book_entries (bill_id) WHERE bill_id IS NOT NULL AND kind = 'entry';

-- Readable references (ADR 0027): MB-XXXXXX, made by the database, never changed.
ALTER TABLE book_entries ADD COLUMN ref text NOT NULL DEFAULT 'MB-' || ref_chars(6);
ALTER TABLE book_entries ADD CONSTRAINT book_entries_ref_key UNIQUE (ref);
ALTER TABLE book_entries ADD CONSTRAINT book_entries_ref_format CHECK (ref ~ '^MB-[2-9A-HJ-NP-Z]{6}$');
ALTER TABLE book_entries ALTER COLUMN ref SET DEFAULT new_ref('MB', 'book_entries');

CREATE FUNCTION book_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION '% is append-only; record a reversal or a newer row instead', TG_TABLE_NAME
        USING ERRCODE = 'restrict_violation';
END $$;
CREATE TRIGGER book_entries_append_only BEFORE UPDATE OR DELETE ON book_entries
    FOR EACH ROW EXECUTE FUNCTION book_append_only();

-- A reversal copies what it undoes (so it can never move a different amount, account or property) and never
-- undoes another reversal. An entry's category must be the operator's or a built-in, in the same direction.
CREATE FUNCTION book_entries_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE o book_entries%ROWTYPE; c book_categories%ROWTYPE;
BEGIN
    IF NEW.kind = 'reversal' THEN
        SELECT * INTO o FROM book_entries WHERE id = NEW.reverses_id;
        IF o.kind = 'reversal' THEN
            RAISE EXCEPTION 'a reversal is never reversed' USING ERRCODE = 'check_violation';
        END IF;
        NEW.operator_id := o.operator_id; NEW.property_id := o.property_id; NEW.direction := o.direction;
        NEW.amount_paise := o.amount_paise; NEW.method := o.method; NEW.category_id := o.category_id;
        NEW.entry_date := o.entry_date; NEW.receipt_upload_id := NULL; NEW.bill_id := NULL;
    END IF;
    SELECT * INTO c FROM book_categories WHERE id = NEW.category_id;
    IF c.direction <> NEW.direction OR (c.operator_id IS NOT NULL AND c.operator_id <> NEW.operator_id) THEN
        RAISE EXCEPTION 'category does not fit this entry' USING ERRCODE = 'check_violation';
    END IF;
    IF NOT EXISTS (SELECT 1 FROM properties WHERE id = NEW.property_id AND operator_id = NEW.operator_id) THEN
        RAISE EXCEPTION 'property is not this operator''s' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER book_entries_check BEFORE INSERT ON book_entries FOR EACH ROW EXECUTE FUNCTION book_entries_check();

-- --- opening balances and cash counts (append-only) -------------------------------------------------------------
-- The newest opening for an account (by date, then time recorded) replaces older ones from its date.
CREATE TABLE book_openings (
    id            uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id   uuid NOT NULL REFERENCES operators(id),
    property_id   uuid NOT NULL REFERENCES properties(id),
    account       text NOT NULL CHECK (account IN ('cash', 'bank')),
    amount_paise  bigint NOT NULL CHECK (amount_paise BETWEEN -10000000000 AND 10000000000),
    as_of         date NOT NULL,                                   -- the balance at the start of this IST day
    created_by    uuid REFERENCES users(id),
    created_at    timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON book_openings (property_id, account, as_of DESC, created_at DESC);
CREATE TRIGGER book_openings_append_only BEFORE UPDATE OR DELETE ON book_openings
    FOR EACH ROW EXECUTE FUNCTION book_append_only();

-- What was counted in the drawer next to what the book expected then. The difference is shown, never corrected.
CREATE TABLE cash_counts (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id     uuid NOT NULL REFERENCES operators(id),
    property_id     uuid NOT NULL REFERENCES properties(id),
    counted_on      date NOT NULL,
    counted_paise   bigint NOT NULL CHECK (counted_paise BETWEEN 0 AND 10000000000),
    expected_paise  bigint NOT NULL,
    note            text CHECK (length(note) <= 300),
    created_by      uuid REFERENCES users(id),
    created_at      timestamptz NOT NULL DEFAULT now()
);
CREATE INDEX ON cash_counts (property_id, created_at DESC);
CREATE TRIGGER cash_counts_append_only BEFORE UPDATE OR DELETE ON cash_counts
    FOR EACH ROW EXECUTE FUNCTION book_append_only();

-- --- the book: own entries + rent-ledger money + gateway booking amounts, without copies -------------------------
-- moves_balance: changes cash or bank (deposit deductions don't: that money was already received).
-- in_profit: counts in profit (deposits received and refunded don't: a deposit is not income).
CREATE VIEW money_book AS
-- 1. The book's own entries that stand (not reversed, not reversals).
SELECT 'book'::text AS source, e.id::text AS source_id, e.ref, e.operator_id, e.property_id, e.entry_date,
       e.direction, e.amount_paise, e.method,
       CASE WHEN e.method = 'cash' THEN 'cash' ELSE 'bank' END AS account,
       e.category_id, c.key AS category_key, c.name AS category_name, e.vendor, e.note,
       e.receipt_upload_id, NULL::text AS document_number, NULL::text AS payment_ref, NULL::text AS stay_ref,
       true AS moves_balance, true AS in_profit, e.created_at
FROM book_entries e JOIN book_categories c ON c.id = e.category_id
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
