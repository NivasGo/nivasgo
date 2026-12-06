-- What each plan includes (Srini, 2026-12-05; docs/adr/0031): feature keys and limits per plan, edited in the
-- admin console (Plans tab) and shown on the owner's Plan & billing cards.
--
-- Features are keys; their words live in @nivasgo/i18n (billing.feature.<key>, en + te), so a key is never shown
-- as is. Limits are whole numbers; NULL means no limit. They are shown, not enforced yet (a later change decides
-- what happens to an owner already over a limit).

ALTER TABLE billing_plans
    ADD COLUMN features       text[] NOT NULL DEFAULT '{}'
        CHECK (features <@ ARRAY['listing', 'requests', 'bed_map', 'rent_reminders', 'compliance', 'online_rent',
                                 'reports', 'priority_support']::text[]),
    ADD COLUMN max_properties int CHECK (max_properties BETWEEN 1 AND 10000),
    ADD COLUMN max_beds       int CHECK (max_beds BETWEEN 1 AND 1000000),
    ADD COLUMN max_team       int CHECK (max_team BETWEEN 0 AND 10000);   -- warden and staff accounts

COMMENT ON COLUMN billing_plans.features IS 'Feature keys the plan includes (i18n billing.feature.<key>)';
COMMENT ON COLUMN billing_plans.max_properties IS 'Properties the plan allows; NULL = no limit (shown, not enforced)';
COMMENT ON COLUMN billing_plans.max_beds IS 'Active beds the plan allows; NULL = no limit (shown, not enforced)';
COMMENT ON COLUMN billing_plans.max_team IS 'Warden and staff accounts; NULL = no limit (shown, not enforced)';

UPDATE billing_plans SET features = '{listing,requests,bed_map}', max_properties = 1, max_beds = 20, max_team = 0
    WHERE key = 'free';
UPDATE billing_plans SET features = '{listing,requests,bed_map,rent_reminders,compliance}', max_properties = 1,
    max_beds = 60, max_team = 2 WHERE key = 'basic';
UPDATE billing_plans SET features = '{listing,requests,bed_map,rent_reminders,compliance,online_rent,reports}',
    max_properties = 3, max_beds = 200, max_team = 10 WHERE key = 'standard';
UPDATE billing_plans SET features = '{listing,requests,bed_map,rent_reminders,compliance,online_rent,reports,priority_support}',
    max_properties = NULL, max_beds = NULL, max_team = NULL WHERE key = 'pro';
