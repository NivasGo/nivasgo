-- A guest who sends a request now stays signed in on that browser (Srini, 2026-12-05: the confirmation must
-- not ask them to log in), so "Set a password to track this request" uses the normal session and the
-- one-time guest password tickets from 038 are no longer needed (docs/adr/0022, amendment 2026-12-05).
DROP TABLE IF EXISTS password_tickets;
