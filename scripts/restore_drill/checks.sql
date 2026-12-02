-- Smoke checks for a restored NivasGo database (scripts/restore_drill/restore_drill.sh).
-- Any failed check raises an error, which stops the drill (psql ON_ERROR_STOP).
-- Output lines are key|value for the report.

-- 1. Every migration in the repo is in the restored copy.
SELECT set_config('drill.expected', :'expected_migrations', false),
       set_config('drill.latest', :'latest_migration', false) \g /dev/null
DO $$
DECLARE n int; expected int := current_setting('drill.expected')::int; latest text := current_setting('drill.latest');
BEGIN
  SELECT count(*) INTO n FROM schema_migrations;
  IF expected > 0 AND n <> expected THEN
    RAISE EXCEPTION 'schema_migrations has % rows, the repo has % migrations', n, expected;
  END IF;
  IF latest <> '' AND NOT EXISTS (SELECT 1 FROM schema_migrations WHERE name = latest) THEN
    RAISE EXCEPTION 'latest migration % is missing', latest;
  END IF;
END $$;

-- 2. The business rules came back with the data: append-only triggers, the no-double-booking exclusion
--    constraint, the masked-Aadhaar CHECK, and PostGIS.
DO $$
BEGIN
  IF (SELECT count(*) FROM pg_trigger WHERE tgname LIKE '%append_only%' AND NOT tgisinternal) < 8 THEN
    RAISE EXCEPTION 'append-only triggers missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint WHERE contype = 'x') THEN
    RAISE EXCEPTION 'exclusion constraints (no double booking) missing';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_constraint c JOIN pg_class t ON t.oid = c.conrelid
                 WHERE t.relname = 'residents' AND c.contype = 'c' AND pg_get_constraintdef(c.oid) LIKE '%id_masked%') THEN
    RAISE EXCEPTION 'masked Aadhaar CHECK missing on residents';
  END IF;
  IF NOT EXISTS (SELECT 1 FROM pg_extension WHERE extname = 'postgis') THEN
    RAISE EXCEPTION 'postgis extension missing';
  END IF;
END $$;

-- 3. Every table and view can be read (views compile against the restored tables).
DO $$
DECLARE r record; total bigint := 0; n bigint; tables int := 0;
BEGIN
  FOR r IN SELECT tablename AS name FROM pg_tables WHERE schemaname = 'public' LOOP
    EXECUTE format('SELECT count(*) FROM %I', r.name) INTO n;
    total := total + n; tables := tables + 1;
  END LOOP;
  FOR r IN SELECT viewname AS name FROM pg_views WHERE schemaname = 'public' LOOP
    EXECUTE format('SELECT 1 FROM %I LIMIT 1', r.name);
  END LOOP;
  PERFORM set_config('drill.rows', total::text, false);
  PERFORM set_config('drill.tables', tables::text, false);
END $$;
SELECT 'tables|' || current_setting('drill.tables');
SELECT 'rows|' || current_setting('drill.rows');

-- 4. Money views compute: balances and effective ledger rows derive from the restored ledger.
DO $$
BEGIN
  PERFORM count(*) FROM stay_balances;
  PERFORM count(*) FROM ledger_effective;
END $$;

-- 5. How fresh is the copy (for the RPO): the newest write among the busiest tables.
WITH newest AS (
  SELECT max(at) AS t FROM audit_log
  UNION ALL SELECT max(at) FROM request_events
  UNION ALL SELECT max(created_at) FROM notifications_outbox
  UNION ALL SELECT max(created_at) FROM ledger_entries
)
SELECT 'newest|' || coalesce(to_char(max(t) AT TIME ZONE 'UTC', 'YYYY-MM-DD"T"HH24:MI:SS"Z"'), '')
     || E'\ndata_age_seconds|' || coalesce(extract(epoch FROM now() - max(t))::bigint::text, 'null')
FROM newest;
