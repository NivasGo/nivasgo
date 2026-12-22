-- Re-applied by app.migrate after every run (idempotent). See 021_db_roles.sql and docs/adr/0025.
-- Nobody but the owner creates objects in the schema.
REVOKE CREATE ON SCHEMA public FROM PUBLIC;
GRANT USAGE ON SCHEMA public TO nivasgo_api, nivasgo_worker, nivasgo_reporting;

-- API and worker: row access on every table, sequences for inserts; never TRUNCATE, REFERENCES or TRIGGER.
REVOKE ALL ON ALL TABLES IN SCHEMA public FROM nivasgo_api, nivasgo_worker, nivasgo_reporting;
GRANT SELECT, INSERT, UPDATE, DELETE ON ALL TABLES IN SCHEMA public TO nivasgo_api, nivasgo_worker;
GRANT USAGE, SELECT ON ALL SEQUENCES IN SCHEMA public TO nivasgo_api, nivasgo_worker;

-- Append-only tables: insert and read only (the triggers refuse changes too; this is the second lock).
REVOKE UPDATE, DELETE ON
  ledger_entries, ledger_documents, audit_log, request_events, payment_events,
  authority_request_approvals, authority_disclosures, authority_exports, transparency_reports,
  book_entries, book_openings, cash_counts, meter_readings, meter_charges
FROM nivasgo_api, nivasgo_worker;

-- The migration history is the owner's.
REVOKE INSERT, UPDATE, DELETE ON schema_migrations FROM nivasgo_api, nivasgo_worker;

-- Reporting: read-only, non-personal tables and views only. Anything with people, contacts, sessions,
-- messages, payments or audit records is left out on purpose; add a table here only after checking it.
GRANT SELECT ON
  cities, localities, landmarks, rooms, beds, compliance_requirements, compliance_status, feature_flags,
  notification_templates, platform_fee_settings, integration_events, transparency_reports,
  bed_availability, property_vacancy, property_review_stats, property_reply_times, schema_migrations,
  property_transit, property_transit_public, place_shortcuts, help_feedback
TO nivasgo_reporting;
