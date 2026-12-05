-- Owner pricing (docs/adr/0035, Srini's request 2026-12-05): plans, size categories by beds, pricing rules
-- (who / which plans / effect / when / limits / priority), each owner's plan with a price lock, NivasGo's own
-- GST invoices for the subscription, and the notices owners get (free period ending, price increase).
--
-- Money is integer paise. NivasGo's subscription money is NivasGo's own revenue (the owner pays us), so it
-- never touches the tenant ledger or split settlement. Invoices are append-only once issued, like the ledger:
-- a payment or a void is a status change recorded with its time; amounts never change.

-- --- plans -------------------------------------------------------------------------------------------------
CREATE TABLE billing_plans (
    key            text PRIMARY KEY CHECK (key ~ '^[a-z][a-z_]{1,20}$'),
    name_en        text NOT NULL CHECK (length(name_en) BETWEEN 2 AND 40),
    name_te        text NOT NULL CHECK (length(name_te) BETWEEN 2 AND 40),
    monthly_paise  bigint NOT NULL CHECK (monthly_paise >= 0),
    annual_paise   bigint NOT NULL CHECK (annual_paise >= 0),
    sort           int NOT NULL UNIQUE,
    active         boolean NOT NULL DEFAULT true,
    updated_at     timestamptz NOT NULL DEFAULT now(),
    updated_by     uuid REFERENCES users(id),
    -- The free plan costs nothing, on either cycle.
    CONSTRAINT free_is_free CHECK (key <> 'free' OR (monthly_paise = 0 AND annual_paise = 0))
);
-- Annual = 10 x monthly (two months free), as launched; admins may change either later.
INSERT INTO billing_plans (key, name_en, name_te, monthly_paise, annual_paise, sort) VALUES
  ('free',     'Free',     'ఉచితం',      0,     0,      10),
  ('basic',    'Basic',    'బేసిక్',      19900, 199000, 20),
  ('standard', 'Standard', 'స్టాండర్డ్',   39900, 399000, 30),
  ('pro',      'Pro',      'ప్రో',        79900, 799000, 40);

-- --- size categories (by active beds across the owner's properties) -----------------------------------
CREATE TABLE billing_bands (
    key       text PRIMARY KEY CHECK (key IN ('small', 'medium', 'large')),
    min_beds  int NOT NULL CHECK (min_beds >= 0),
    max_beds  int CHECK (max_beds IS NULL OR max_beds >= min_beds),   -- NULL: no upper limit
    sort      int NOT NULL UNIQUE,
    updated_at timestamptz NOT NULL DEFAULT now(),
    updated_by uuid REFERENCES users(id)
);
INSERT INTO billing_bands (key, min_beds, max_beds, sort) VALUES
  ('small', 0, 20, 10), ('medium', 21, 60, 20), ('large', 61, NULL, 30);

-- Bands must not overlap and must leave no gap: checked after any change (deferred, so a pair of updates in
-- one transaction can move a boundary).
CREATE FUNCTION billing_bands_check() RETURNS trigger LANGUAGE plpgsql AS $$
DECLARE r record; prev_max int := -1; n int := 0;
BEGIN
    FOR r IN SELECT * FROM billing_bands ORDER BY sort LOOP
        n := n + 1;
        IF r.min_beds <> prev_max + 1 THEN
            RAISE EXCEPTION 'billing bands must start at 0 and leave no gap or overlap' USING ERRCODE = '23514';
        END IF;
        IF r.max_beds IS NULL THEN prev_max := NULL; EXIT; END IF;
        prev_max := r.max_beds;
    END LOOP;
    IF prev_max IS NOT NULL OR n <> (SELECT count(*) FROM billing_bands) THEN
        RAISE EXCEPTION 'the last billing band has no upper limit' USING ERRCODE = '23514';
    END IF;
    RETURN NULL;
END $$;
CREATE CONSTRAINT TRIGGER billing_bands_contiguous AFTER INSERT OR UPDATE OR DELETE ON billing_bands
    DEFERRABLE INITIALLY DEFERRED FOR EACH ROW EXECUTE FUNCTION billing_bands_check();

-- --- each owner's plan --------------------------------------------------------------------------------------
CREATE TABLE operator_billing (
    operator_id        uuid PRIMARY KEY REFERENCES operators(id),
    plan_key           text NOT NULL DEFAULT 'free' REFERENCES billing_plans(key),
    cycle              text NOT NULL DEFAULT 'monthly' CHECK (cycle IN ('monthly', 'annual')),
    band_override      text REFERENCES billing_bands(key),           -- set by an admin, with a reason
    band_override_reason text CHECK (band_override_reason IS NULL OR length(trim(band_override_reason)) BETWEEN 5 AND 300),
    period_start       date,                                          -- NULL on Free
    period_end         date,                                          -- the next bill date (exclusive end)
    locked_price_paise bigint CHECK (locked_price_paise >= 0),        -- what this period costs, before GST
    locked_rule_ids    uuid[] NOT NULL DEFAULT '{}',                  -- the rules that made that price
    pending_plan_key   text REFERENCES billing_plans(key),            -- a downgrade, from period_end
    pending_cycle      text CHECK (pending_cycle IN ('monthly', 'annual')),
    status             text NOT NULL DEFAULT 'active' CHECK (status IN ('active', 'grace')),
    grace_until        date,                                          -- unpaid: Free after this day
    autopay            text NOT NULL DEFAULT 'off' CHECK (autopay IN ('off', 'upi_autopay', 'card')),
    promo_code         text CHECK (promo_code ~ '^[A-Z0-9]{4,20}$'),
    increase_notice_at timestamptz,                                   -- 30 days' notice of the next price
    increase_notice_paise bigint CHECK (increase_notice_paise >= 0),
    updated_at         timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT paid_plan_has_period CHECK (
        plan_key = 'free' OR (period_start IS NOT NULL AND period_end > period_start AND locked_price_paise IS NOT NULL)),
    CONSTRAINT grace_has_date CHECK ((status = 'grace') = (grace_until IS NOT NULL)),
    CONSTRAINT override_has_reason CHECK ((band_override IS NULL) = (band_override_reason IS NULL))
);

-- --- pricing rules ------------------------------------------------------------------------------------------
CREATE TABLE pricing_rules (
    id              uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    name            text NOT NULL CHECK (length(trim(name)) BETWEEN 3 AND 80),
    status          text NOT NULL DEFAULT 'draft' CHECK (status IN ('draft', 'active', 'ended')),
    -- Who (each list empty = anyone). An owner matches a list when one of their properties does.
    states          text[] NOT NULL DEFAULT '{}',
    city_slugs      text[] NOT NULL DEFAULT '{}',
    locality_ids    uuid[] NOT NULL DEFAULT '{}',
    bands           text[] NOT NULL DEFAULT '{}' CHECK (bands <@ ARRAY['small', 'medium', 'large']),
    property_types  text[] NOT NULL DEFAULT '{}',
    operator_ids    uuid[] NOT NULL DEFAULT '{}',
    -- Which plans it changes (at least one; never Free).
    plan_keys       text[] NOT NULL CHECK (cardinality(plan_keys) > 0 AND NOT ('free' = ANY (plan_keys))),
    -- Effect on the monthly price (annual: the same effect on the annual price; set_price x 10).
    effect          text NOT NULL CHECK (effect IN ('set_price', 'percent_off', 'amount_off', 'free')),
    value           bigint,
    -- When: a date window (IST calendar days, inclusive) and/or the first N days or months after joining.
    starts_on       date,
    ends_on         date CHECK (ends_on IS NULL OR starts_on IS NULL OR ends_on >= starts_on),
    first_days      int CHECK (first_days BETWEEN 1 AND 730),
    first_months    int CHECK (first_months BETWEEN 1 AND 24),
    -- Limits.
    max_owners      int CHECK (max_owners >= 1),
    promo_code      text CHECK (promo_code ~ '^[A-Z0-9]{4,20}$'),
    -- Priority: the most specific rule wins; priority breaks ties. Stackable rules add on top.
    stackable       boolean NOT NULL DEFAULT false,
    priority        int NOT NULL DEFAULT 0 CHECK (priority BETWEEN -100 AND 100),
    note            text CHECK (length(note) <= 500),                 -- internal; owners never see it
    created_by      uuid REFERENCES users(id),
    created_at      timestamptz NOT NULL DEFAULT now(),
    updated_at      timestamptz NOT NULL DEFAULT now(),
    activated_by    uuid REFERENCES users(id),
    activated_at    timestamptz,
    ended_by        uuid REFERENCES users(id),
    ended_at        timestamptz,
    CONSTRAINT effect_value CHECK (CASE effect
        WHEN 'free'        THEN value IS NULL
        WHEN 'percent_off' THEN value BETWEEN 1 AND 100
        WHEN 'amount_off'  THEN value >= 100
        WHEN 'set_price'   THEN value >= 0 END),
    CONSTRAINT one_joining_window CHECK (first_days IS NULL OR first_months IS NULL),
    CONSTRAINT activation_recorded CHECK (status = 'draft' OR activated_at IS NOT NULL),
    CONSTRAINT end_recorded CHECK ((status = 'ended') = (ended_at IS NOT NULL))
);
CREATE INDEX pricing_rules_active ON pricing_rules (status) WHERE status = 'active';
CREATE UNIQUE INDEX pricing_rules_promo ON pricing_rules (promo_code) WHERE promo_code IS NOT NULL AND status <> 'ended';

-- Only drafts are edited. An active rule may only be ended; an ended rule never changes again.
CREATE FUNCTION pricing_rules_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        IF OLD.status <> 'draft' THEN
            RAISE EXCEPTION 'only a draft pricing rule can be deleted' USING ERRCODE = '23514';
        END IF;
        RETURN OLD;
    END IF;
    IF OLD.status = 'ended' THEN
        RAISE EXCEPTION 'an ended pricing rule does not change' USING ERRCODE = '23514';
    END IF;
    IF OLD.status = 'active' AND (NEW.status <> 'ended' OR
        (NEW.name, NEW.states, NEW.city_slugs, NEW.locality_ids, NEW.bands, NEW.property_types, NEW.operator_ids,
         NEW.plan_keys, NEW.effect, NEW.value, NEW.starts_on, NEW.ends_on, NEW.first_days, NEW.first_months,
         NEW.max_owners, NEW.promo_code, NEW.stackable, NEW.priority)
        IS DISTINCT FROM
        (OLD.name, OLD.states, OLD.city_slugs, OLD.locality_ids, OLD.bands, OLD.property_types, OLD.operator_ids,
         OLD.plan_keys, OLD.effect, OLD.value, OLD.starts_on, OLD.ends_on, OLD.first_days, OLD.first_months,
         OLD.max_owners, OLD.promo_code, OLD.stackable, OLD.priority)) THEN
        RAISE EXCEPTION 'an active pricing rule can only be ended' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER pricing_rules_guard BEFORE UPDATE OR DELETE ON pricing_rules
    FOR EACH ROW EXECUTE FUNCTION pricing_rules_guard();

-- "First N owners": an owner counts once, when a rule first prices a bill for them.
CREATE TABLE pricing_rule_redemptions (
    rule_id      uuid NOT NULL REFERENCES pricing_rules(id),
    operator_id  uuid NOT NULL REFERENCES operators(id),
    at           timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (rule_id, operator_id)
);

-- --- NivasGo's subscription invoices (GST, 18% exclusive) -------------------------------------------------
CREATE TABLE subscription_invoice_counters (
    fy           text PRIMARY KEY CHECK (fy ~ '^[0-9]{2}-[0-9]{2}$'),
    last_number  integer NOT NULL DEFAULT 0
);

CREATE TABLE subscription_invoices (
    id               uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    number           text NOT NULL UNIQUE CHECK (number ~ '^NGS/[0-9]{2}-[0-9]{2}/[0-9]{6}$'),  -- 16 chars (GST)
    operator_id      uuid NOT NULL REFERENCES operators(id),
    plan_key         text NOT NULL REFERENCES billing_plans(key),
    cycle            text NOT NULL CHECK (cycle IN ('monthly', 'annual')),
    period_start     date NOT NULL,
    period_end       date NOT NULL CHECK (period_end > period_start),
    list_paise       bigint NOT NULL CHECK (list_paise >= 0),         -- the plan's price
    discount_paise   bigint NOT NULL CHECK (discount_paise >= 0 AND discount_paise <= list_paise),
    taxable_paise    bigint NOT NULL CHECK (taxable_paise = list_paise - discount_paise),
    cgst_paise       bigint NOT NULL DEFAULT 0 CHECK (cgst_paise >= 0),
    sgst_paise       bigint NOT NULL DEFAULT 0 CHECK (sgst_paise >= 0),
    igst_paise       bigint NOT NULL DEFAULT 0 CHECK (igst_paise >= 0),
    total_paise      bigint NOT NULL CHECK (total_paise = taxable_paise + cgst_paise + sgst_paise + igst_paise),
    rule_ids         uuid[] NOT NULL DEFAULT '{}',
    -- Snapshot at issue (GST): seller, buyer and place of supply.
    seller_gstin     text,
    sac_code         text NOT NULL,
    buyer_legal_name text,
    buyer_gstin      text,
    place_of_supply  text NOT NULL,                                   -- the owner's state
    issued_at        timestamptz NOT NULL DEFAULT now(),
    due_on           date NOT NULL,
    status           text NOT NULL DEFAULT 'due' CHECK (status IN ('due', 'paid', 'void')),
    paid_at          timestamptz,
    paid_via         text CHECK (paid_via IN ('upi_autopay', 'card', 'upi', 'netbanking')),
    provider         text,
    provider_payment_id text UNIQUE,                                  -- idempotent payment updates
    voided_at        timestamptz,
    void_reason      text CHECK (void_reason IS NULL OR length(trim(void_reason)) BETWEEN 5 AND 300),
    CONSTRAINT one_tax_kind CHECK (igst_paise = 0 OR (cgst_paise = 0 AND sgst_paise = 0)),
    CONSTRAINT paid_recorded CHECK ((status = 'paid') = (paid_at IS NOT NULL AND paid_via IS NOT NULL)),
    CONSTRAINT void_recorded CHECK ((status = 'void') = (voided_at IS NOT NULL AND void_reason IS NOT NULL)),
    CONSTRAINT nothing_to_pay_on_zero CHECK (total_paise > 0)
);
CREATE INDEX ON subscription_invoices (operator_id, issued_at DESC);
-- One bill per plan period (a renewal run twice issues nothing new); an upgrade the same day is a new plan.
CREATE UNIQUE INDEX one_open_invoice_per_period ON subscription_invoices (operator_id, period_start, plan_key, cycle)
    WHERE status <> 'void';

-- Issued amounts and the GST snapshot never change; only due -> paid / due -> void, once.
CREATE FUNCTION subscription_invoices_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'subscription invoices are never deleted' USING ERRCODE = '23514';
    END IF;
    IF OLD.status <> 'due' OR NEW.status = 'due' THEN
        RAISE EXCEPTION 'a subscription invoice only moves once, from due to paid or void' USING ERRCODE = '23514';
    END IF;
    IF (NEW.number, NEW.operator_id, NEW.plan_key, NEW.cycle, NEW.period_start, NEW.period_end, NEW.list_paise,
        NEW.discount_paise, NEW.taxable_paise, NEW.cgst_paise, NEW.sgst_paise, NEW.igst_paise, NEW.total_paise,
        NEW.rule_ids, NEW.seller_gstin, NEW.sac_code, NEW.buyer_legal_name, NEW.buyer_gstin, NEW.place_of_supply,
        NEW.issued_at, NEW.due_on)
       IS DISTINCT FROM
       (OLD.number, OLD.operator_id, OLD.plan_key, OLD.cycle, OLD.period_start, OLD.period_end, OLD.list_paise,
        OLD.discount_paise, OLD.taxable_paise, OLD.cgst_paise, OLD.sgst_paise, OLD.igst_paise, OLD.total_paise,
        OLD.rule_ids, OLD.seller_gstin, OLD.sac_code, OLD.buyer_legal_name, OLD.buyer_gstin, OLD.place_of_supply,
        OLD.issued_at, OLD.due_on) THEN
        RAISE EXCEPTION 'an issued subscription invoice does not change' USING ERRCODE = '23514';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER subscription_invoices_guard BEFORE UPDATE OR DELETE ON subscription_invoices
    FOR EACH ROW EXECUTE FUNCTION subscription_invoices_guard();

-- --- notices sent to owners (each once) ---------------------------------------------------------------------
CREATE TABLE billing_notices (
    operator_id  uuid NOT NULL REFERENCES operators(id),
    kind         text NOT NULL CHECK (kind IN ('free_ending_7', 'free_ending_1', 'price_increase', 'invoice_due',
                                                'grace_started', 'moved_to_free', 'paid')),
    about        text NOT NULL,                -- the date or invoice number it is about
    sent_at      timestamptz NOT NULL DEFAULT now(),
    PRIMARY KEY (operator_id, kind, about)
);

-- Every owner has a billing row: Free until they choose a plan.
INSERT INTO operator_billing (operator_id) SELECT id FROM operators ON CONFLICT DO NOTHING;
CREATE FUNCTION operator_billing_default() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    INSERT INTO operator_billing (operator_id) VALUES (NEW.id) ON CONFLICT DO NOTHING;
    RETURN NEW;
END $$;
CREATE TRIGGER operators_billing_row AFTER INSERT ON operators
    FOR EACH ROW EXECUTE FUNCTION operator_billing_default();
