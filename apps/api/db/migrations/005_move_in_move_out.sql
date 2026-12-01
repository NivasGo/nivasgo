-- 005_move_in_move_out: product wording is "Move-in / Move-out", never check-in / check-out
-- (docs/design/README.md). Rename the columns so the API and the generated client never expose
-- the old words. Postgres rewrites dependent views, CHECKs, the exclusion constraint and the
-- partial indexes automatically on RENAME COLUMN.
ALTER TABLE stays RENAME COLUMN check_in  TO move_in_date;
ALTER TABLE stays RENAME COLUMN check_out TO move_out_date;

-- Audit action names follow the same wording (no production data exists yet).
UPDATE audit_log SET action = 'stay.move_in'  WHERE action = 'stay.check_in';
UPDATE audit_log SET action = 'stay.move_out' WHERE action = 'stay.check_out';
