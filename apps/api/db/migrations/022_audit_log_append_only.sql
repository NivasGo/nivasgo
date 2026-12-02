-- 022_audit_log_append_only: the audit log is append-only in the database itself, like the ledger and the
-- authority records (ASVS 7.3.3, found in the Phase 11 self-review). The API and worker roles already lack
-- UPDATE and DELETE on it (021); this trigger also binds the schema owner. TRUNCATE is not a row event,
-- so only the owner (tests, the seed reset) can empty it.
CREATE FUNCTION audit_log_append_only() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    RAISE EXCEPTION 'audit_log rows are never changed or deleted'
        USING ERRCODE = 'check_violation', CONSTRAINT = 'audit_log_append_only';
END $$;
CREATE TRIGGER audit_log_append_only BEFORE UPDATE OR DELETE ON audit_log
    FOR EACH ROW EXECUTE FUNCTION audit_log_append_only();
