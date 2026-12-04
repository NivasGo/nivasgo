-- Readable references (SaaradhiGo lessons, item 3): what a person reads, says on the phone or types into
-- support. Six characters after a prefix, from an alphabet without 0/O/1/I so nobody confuses them:
--   BK- bookings   VS- visits   PY- payment orders   RF- refunds   MI- move-ins (stays)
-- A reference only names a record. It never opens or pays anything: pay links and payment status keep the
-- unguessable `ng_` reference (payment_orders.reference), which is never shown to a person.
-- Invoice and receipt numbers stay sequential per operator and financial year (GST), and get shorter
-- (GST allows 16 characters): INV/2026-27/000123 (18) becomes INV/26-27/000123 (16).

CREATE FUNCTION ref_chars(n integer) RETURNS text LANGUAGE sql VOLATILE AS $$
    -- 32 symbols, so byte % 32 is unbiased. No 0, O, 1 or I.
    SELECT string_agg(substr('23456789ABCDEFGHJKLMNPQRSTUVWXYZ', (get_byte(b, i) % 32) + 1, 1), '' ORDER BY i)
    FROM (SELECT gen_random_bytes(n) AS b) r, generate_series(0, n - 1) AS i
$$;

-- A new reference for `tbl`, drawn again until it is not taken (the unique index is the final guard).
CREATE FUNCTION new_ref(prefix text, tbl regclass) RETURNS text LANGUAGE plpgsql VOLATILE AS $$
DECLARE
    candidate text;
    taken     boolean;
BEGIN
    FOR attempt IN 1..20 LOOP
        candidate := prefix || '-' || ref_chars(6);
        EXECUTE format('SELECT EXISTS (SELECT 1 FROM %s WHERE ref = $1)', tbl) INTO taken USING candidate;
        IF NOT taken THEN
            RETURN candidate;
        END IF;
    END LOOP;
    RAISE EXCEPTION 'no free reference for %', tbl;
END $$;

-- A reference never changes once given.
CREATE FUNCTION keep_ref() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.ref IS DISTINCT FROM OLD.ref THEN
        RAISE EXCEPTION 'a reference never changes' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;

-- Existing rows get theirs from the column default while the table is rewritten, so no UPDATE runs and no
-- status or payment trigger fires. Then the default switches to new_ref(), which checks for clashes.
DO $$
DECLARE
    t record;
BEGIN
    FOR t IN SELECT * FROM (VALUES ('bookings', 'BK'), ('visits', 'VS'), ('payment_orders', 'PY'),
                                   ('refunds', 'RF'), ('stays', 'MI')) v(tbl, prefix)
    LOOP
        EXECUTE format('ALTER TABLE %I ADD COLUMN ref text NOT NULL DEFAULT %L || ''-'' || ref_chars(6)',
                       t.tbl, t.prefix);
        EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I UNIQUE (ref)', t.tbl, t.tbl || '_ref_key');
        EXECUTE format('ALTER TABLE %I ADD CONSTRAINT %I CHECK (ref ~ %L)', t.tbl, t.tbl || '_ref_format',
                       '^' || t.prefix || '-[2-9A-HJ-NP-Z]{6}$');
        EXECUTE format('ALTER TABLE %I ALTER COLUMN ref SET DEFAULT new_ref(%L, %L)', t.tbl, t.prefix, t.tbl);
        EXECUTE format('CREATE TRIGGER %I BEFORE UPDATE OF ref ON %I FOR EACH ROW EXECUTE FUNCTION keep_ref()',
                       t.tbl || '_keep_ref', t.tbl);
    END LOOP;
END $$;

-- GST: a document number is at most 16 characters of letters, digits, '-' and '/'. Numbers already issued
-- are legal documents and stay as they are (NOT VALID); new ones are checked.
ALTER TABLE ledger_documents ADD CONSTRAINT ledger_documents_number_gst
    CHECK (number ~ '^[A-Za-z0-9/-]{1,16}$') NOT VALID;

-- "2026-27" -> "26-27". The counter keeps its key (operator, kind, financial year), so numbering carries on
-- from the last number issued.
CREATE FUNCTION short_financial_year(fy text) RETURNS text LANGUAGE sql IMMUTABLE AS $$
    SELECT substr(fy, 3)
$$;

CREATE OR REPLACE FUNCTION issue_ledger_document() RETURNS trigger LANGUAGE plpgsql AS $$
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
            CASE v_kind WHEN 'invoice' THEN 'INV' ELSE 'RCT' END || '/' || short_financial_year(v_fy) || '/'
                || lpad(v_n::text, 6, '0'),
            coalesce(v_op.legal_name, v_op.name), v_op.gstin, NEW.amount_paise);
    RETURN NEW;
END $$;
