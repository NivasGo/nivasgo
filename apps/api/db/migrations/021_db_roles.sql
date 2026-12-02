-- 021_db_roles: least-privilege database roles (docs/adr/0025). Group roles only (NOLOGIN); each
-- environment creates its own login users and makes them members (docs/runbooks/database-roles.md):
--   migrations: the owner of every object (the user that runs app.migrate; RDS master or a dedicated one)
--   nivasgo_api        the API: reads and writes rows; no DDL, no TRUNCATE, never UPDATE/DELETE on
--                      append-only tables (ledger, audit log, events, approvals, disclosures, exports)
--   nivasgo_worker     background jobs (outbox, reconciliation, cleanup): same row rights as the API
--   nivasgo_reporting  read-only, and only non-personal tables and views (allow-list in db/grants.sql)
-- The grants themselves live in db/grants.sql, which app.migrate re-applies after every run, so a table
-- added by a later migration gets the same rules without anyone remembering to grant it.
DO $$
DECLARE r text;
BEGIN
  FOREACH r IN ARRAY ARRAY['nivasgo_api', 'nivasgo_worker', 'nivasgo_reporting'] LOOP
    IF NOT EXISTS (SELECT 1 FROM pg_roles WHERE rolname = r) THEN
      EXECUTE format('CREATE ROLE %I NOLOGIN NOSUPERUSER NOCREATEDB NOCREATEROLE NOBYPASSRLS', r);
    END IF;
  END LOOP;
END $$;
