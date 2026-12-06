-- A staff member's app login (follow-up 3, 2026-12-06; docs/adr/0032 §2). The owner links a person on the payroll
-- to the user who logs in for them: only a user with an active warden or staff grant for the same operator
-- (role_grants, ADR 0013). Checked whenever the link is set or changed; a grant revoked later leaves the link as
-- history (saving the person's other details keeps it).

CREATE FUNCTION staff_member_login_on_team() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
    IF NEW.user_id IS NOT NULL AND (TG_OP = 'INSERT' OR NEW.user_id IS DISTINCT FROM OLD.user_id) AND NOT EXISTS (
        SELECT 1 FROM role_grants g
        WHERE g.user_id = NEW.user_id AND g.operator_id = NEW.operator_id AND g.revoked_at IS NULL
          AND g.role IN ('warden', 'staff')) THEN
        RAISE EXCEPTION 'the login is not a warden or staff member of this operator'
            USING ERRCODE = 'check_violation', CONSTRAINT = 'staff_login_on_team';
    END IF;
    RETURN NEW;
END $$;
CREATE TRIGGER staff_members_login_on_team BEFORE INSERT OR UPDATE OF user_id ON staff_members
    FOR EACH ROW EXECUTE FUNCTION staff_member_login_on_team();
