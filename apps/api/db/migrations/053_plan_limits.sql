-- Plan limits are enforced on additions only (Srini, 2026-12-06; docs/adr/0031 §11). "Enforce only when adding
-- (property, beds, staff login) beyond the plan, with an upgrade prompt. Owners already over get a banner and 30
-- days' notice; after that only new additions are blocked. Never lock existing data or operations."
--
-- The API (app/plan_limits.py) checks an addition against the plan's limit (migration 045) and the counts. This
-- table records the 30 days' notice of an owner who is over a limit: when it started, the day additions beyond
-- the limit stop, and when (and why) it cleared. Existing data is never touched by it, and nothing here blocks an
-- edit, a move-in or move-out, a payment or a read.

CREATE TABLE plan_limit_notices (
    id           uuid PRIMARY KEY DEFAULT gen_random_uuid(),
    operator_id  uuid NOT NULL REFERENCES operators(id),
    limit_key    text NOT NULL CHECK (limit_key IN ('properties', 'beds', 'team')),
    plan_key     text NOT NULL REFERENCES billing_plans(key),   -- the plan they were on when it started
    allowed      int  NOT NULL CHECK (allowed >= 0),             -- that plan's limit then
    had          int  NOT NULL,                                  -- what they had then (more than allowed)
    started_on   date NOT NULL,                                  -- IST day the notice started
    ends_on      date NOT NULL,                                  -- from this day, additions beyond the limit stop
    cleared_at   timestamptz,                                    -- back within the limit, or a plan that allows it
    cleared_why  text CHECK (cleared_why IN ('under_limit', 'plan_changed')),
    created_at   timestamptz NOT NULL DEFAULT now(),
    CONSTRAINT notice_over_limit CHECK (had > allowed),
    CONSTRAINT notice_ends_after_start CHECK (ends_on > started_on),
    CONSTRAINT cleared_has_why CHECK ((cleared_at IS NULL) = (cleared_why IS NULL))
);
-- One running notice per owner and limit.
CREATE UNIQUE INDEX plan_limit_notices_open ON plan_limit_notices (operator_id, limit_key) WHERE cleared_at IS NULL;

-- A notice keeps its dates and numbers; the only change is clearing it, once.
CREATE FUNCTION plan_limit_notice_guard() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF TG_OP = 'DELETE' THEN
        RAISE EXCEPTION 'plan limit notices are kept' USING ERRCODE = 'restrict_violation';
    END IF;
    IF OLD.cleared_at IS NOT NULL OR NEW.operator_id <> OLD.operator_id OR NEW.limit_key <> OLD.limit_key
       OR NEW.plan_key <> OLD.plan_key OR NEW.allowed <> OLD.allowed OR NEW.had <> OLD.had
       OR NEW.started_on <> OLD.started_on OR NEW.ends_on <> OLD.ends_on THEN
        RAISE EXCEPTION 'a plan limit notice can only be cleared, once' USING ERRCODE = 'check_violation';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER plan_limit_notices_guard BEFORE UPDATE OR DELETE ON plan_limit_notices
    FOR EACH ROW EXECUTE FUNCTION plan_limit_notice_guard();

COMMENT ON TABLE plan_limit_notices IS
    'Owners over a plan limit: 30 days notice, then only additions beyond the limit stop (docs/adr/0031 §11)';

-- The two messages of a notice (when it starts, and 7 days before it ends), each once.
ALTER TABLE billing_notices DROP CONSTRAINT billing_notices_kind_check;
ALTER TABLE billing_notices ADD CONSTRAINT billing_notices_kind_check
    CHECK (kind IN ('free_ending_7', 'free_ending_1', 'price_increase', 'invoice_due', 'grace_started',
                    'moved_to_free', 'paid', 'plan_limit_started', 'plan_limit_ending'));

COMMENT ON COLUMN billing_plans.max_properties IS
    'Properties the plan allows; NULL = no limit. Enforced when adding (docs/adr/0031 §11)';
COMMENT ON COLUMN billing_plans.max_beds IS
    'Active beds the plan allows; NULL = no limit. Enforced when adding (docs/adr/0031 §11)';
COMMENT ON COLUMN billing_plans.max_team IS
    'Warden and staff logins (active grants); NULL = no limit. Enforced when adding (docs/adr/0031 §11)';
