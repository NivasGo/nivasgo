-- The weekly plan-limit reminder (docs/adr/0031 §11; Srini, owner experience pass 2026-12-07): the warning left
-- Today for Plan & billing, and owners still over a limit get a reminder at most once every 7 days.
ALTER TABLE billing_notices DROP CONSTRAINT billing_notices_kind_check;
ALTER TABLE billing_notices ADD CONSTRAINT billing_notices_kind_check
    CHECK (kind IN ('free_ending_7', 'free_ending_1', 'price_increase', 'invoice_due', 'grace_started',
                    'moved_to_free', 'paid', 'plan_limit_started', 'plan_limit_ending', 'plan_limit_weekly'));
