-- Online payment rules (migration 073) get a preset reason, stored as a code so owners and admins read it in their
-- own language; the free-text reason becomes an optional note. A rule keeps at least one of the two. Existing rules
-- keep their free text (no code). Rules are still only ever ended, never changed: the guard now covers the code too.

ALTER TABLE payment_gateway_rules
    ADD COLUMN reason_code text CHECK (reason_code IN ('owner_asked', 'gateway_kyc_pending', 'fraud_review',
                                                       'support_follow_up')),
    ALTER COLUMN reason DROP NOT NULL,
    ADD CONSTRAINT reason_given CHECK (reason_code IS NOT NULL OR reason IS NOT NULL);

CREATE OR REPLACE FUNCTION payment_gateway_rules_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' OR OLD.ended_at IS NOT NULL
       OR (NEW.city_slug, NEW.operator_id, NEW.purpose, NEW.online_allowed, NEW.reason, NEW.reason_code, NEW.created_by,
           NEW.created_at)
          IS DISTINCT FROM (OLD.city_slug, OLD.operator_id, OLD.purpose, OLD.online_allowed, OLD.reason,
                            OLD.reason_code, OLD.created_by, OLD.created_at) THEN
        RAISE EXCEPTION 'a gateway rule is only ended, once' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
