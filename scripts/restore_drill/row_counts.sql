-- Row count of every table, one `table|count` line each, sorted by name. Run on the source (quiet: nothing
-- writing) to make the expected file, and on the restored copy to compare (restore_drill.sh, EXPECTED_ROW_COUNTS).
SELECT format('SELECT %L || ''|'' || count(*) FROM %I', tablename, tablename)
FROM pg_tables WHERE schemaname = 'public' ORDER BY tablename \gexec
