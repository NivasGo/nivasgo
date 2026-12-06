-- Free plan limits (Srini, 2026-12-06): "1 property, 30 beds, 1 warden login". Migration 045 set Free to 1 property,
-- 20 beds and no warden or staff accounts; 045 is merged, so the change is a new migration (docs/adr/0031 §11).
-- The team limit counts warden and staff logins together: Free allows one of them in total (a warden, or a staff
-- login instead). Owners over the new numbers get the usual 30 days' notice; nobody loses anything.
UPDATE billing_plans SET max_properties = 1, max_beds = 30, max_team = 1, updated_at = now() WHERE key = 'free';
