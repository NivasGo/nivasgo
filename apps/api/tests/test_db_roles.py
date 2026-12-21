"""Phase 11 (docs/adr/0025): least-privilege database roles, the startup check that the API is not the
schema owner, and JWT signing-key rotation by `kid`."""
import uuid
from dataclasses import replace

import jwt
import psycopg
import pytest

from app.config import check_database_role, settings
from app.errors import ApiError
from app.security import tokens
from tests.conftest import TEST_DSN

APPEND_ONLY = ["ledger_entries", "ledger_documents", "audit_log", "request_events", "payment_events",
               "authority_request_approvals", "authority_disclosures", "authority_exports",
               "transparency_reports", "book_entries", "book_openings", "cash_counts", "meter_readings",
               "meter_charges"]


def as_role(role: str):
    """A connection acting as one of the group roles (SET ROLE from the test superuser)."""
    conn = psycopg.connect(TEST_DSN, autocommit=True)
    conn.execute(f"SET ROLE {role}")
    return conn


def refused(conn, sql: str, params=()) -> bool:
    try:
        conn.execute(sql, params)
    except psycopg.errors.InsufficientPrivilege:
        return True
    return False


@pytest.mark.parametrize("role", ["nivasgo_api", "nivasgo_worker"])
def test_the_api_and_worker_cannot_change_the_schema(db, role):
    with as_role(role) as c:
        assert c.execute("SELECT count(*) FROM users").fetchone()[0] >= 0  # reads rows
        assert refused(c, "ALTER TABLE users ADD COLUMN x int")
        assert refused(c, "DROP TABLE rate_limit_events")
        assert refused(c, "TRUNCATE rate_limit_events")
        assert refused(c, "CREATE TABLE sneaky (id int)")
        assert refused(c, "DROP TRIGGER ledger_append_only ON ledger_entries")
        assert refused(c, "INSERT INTO schema_migrations (name) VALUES ('999_fake.sql')")


@pytest.mark.parametrize("role", ["nivasgo_api", "nivasgo_worker"])
@pytest.mark.parametrize("table", APPEND_ONLY)
def test_append_only_tables_take_inserts_only(db, role, table):
    col = db.execute("""SELECT column_name FROM information_schema.columns WHERE table_name = %s
                        ORDER BY ordinal_position LIMIT 1""", (table,)).fetchone()[0]
    with as_role(role) as c:
        c.execute(f"SELECT 1 FROM {table} LIMIT 1")  # may read
        assert refused(c, f"UPDATE {table} SET {col} = {col} WHERE false")
        assert refused(c, f"DELETE FROM {table} WHERE false")
        assert refused(c, f"TRUNCATE {table}")


def test_the_api_can_insert_into_the_audit_log_and_work_normal_tables(db):
    uid = db.execute("""INSERT INTO users (phone, name, terms_version, terms_accepted_at, privacy_version,
                                           privacy_accepted_at)
                        VALUES ('+919000201234', 'Role Test', 't', now(), 't', now()) RETURNING id""").fetchone()[0]
    with as_role("nivasgo_api") as c:
        c.execute("INSERT INTO audit_log (actor_id, action, entity, entity_id) VALUES (%s, 'x', 'y', 'z')", (uid,))
        c.execute("UPDATE users SET name = 'Role Test 2' WHERE id = %s", (uid,))
        c.execute("INSERT INTO rate_limit_events (bucket, key_hash) VALUES ('t', 'h')")
        c.execute("DELETE FROM rate_limit_events WHERE bucket = 't'")


def test_reporting_reads_only_non_personal_tables(db):
    with as_role("nivasgo_reporting") as c:
        c.execute("SELECT count(*) FROM property_vacancy")
        c.execute("SELECT count(*) FROM cities")
        for table in ("users", "residents", "stays", "bookings", "audit_log", "ledger_entries", "auth_sessions",
                      "notifications_outbox", "payment_orders", "authority_disclosures", "properties"):
            assert refused(c, f"SELECT 1 FROM {table} LIMIT 1"), table
        assert refused(c, "UPDATE cities SET name = name WHERE false")


def test_grants_follow_new_tables(db):
    """db/grants.sql runs after every migration, so a table added later is covered without a manual grant."""
    from app.migrate import GRANTS

    db.execute("CREATE TABLE phase11_probe (id int)")
    try:
        db.execute(GRANTS.read_text())
        with as_role("nivasgo_api") as c:
            c.execute("INSERT INTO phase11_probe VALUES (1)")
            assert refused(c, "TRUNCATE phase11_probe")
        with as_role("nivasgo_reporting") as c:
            assert refused(c, "SELECT * FROM phase11_probe")
    finally:
        db.execute("DROP TABLE phase11_probe")


def test_startup_refuses_a_superuser_or_owner_and_accepts_a_member(db):
    assert "superuser" in " ".join(check_database_role("api", TEST_DSN))
    assert check_database_role("migrate", TEST_DSN) == []  # migrations run as the owner
    name = f"api_login_{uuid.uuid4().hex[:8]}"
    db.execute(f"CREATE ROLE {name} LOGIN PASSWORD 'role-test-pw' IN ROLE nivasgo_api")
    try:
        user_dsn = psycopg.conninfo.make_conninfo(TEST_DSN, user=name, password="role-test-pw")
        assert check_database_role("api", user_dsn) == []
        problems = check_database_role("worker", user_dsn)  # the API's user is not the worker's
        assert problems == ["DATABASE_URL must be a member of nivasgo_worker"]
    finally:
        db.execute(f"DROP ROLE {name}")


# --- JWT key rotation (docs/runbooks/secrets-and-keys.md) -------------------------------------------------

OLD = "k2026a:" + "a" * 40
NEW = "k2026b:" + "b" * 40


def test_jwt_rotation_by_kid(monkeypatch):
    uid, sid = uuid.uuid4(), uuid.uuid4()
    monkeypatch.setattr(tokens, "settings", replace(settings, jwt_keys=OLD))
    old_token, _ = tokens.issue_access_token(uid, sid, "web")
    assert jwt.get_unverified_header(old_token)["kid"] == "k2026a"

    # Step 2: the new key is added second. Old tokens still verify; new ones are still signed with the old key.
    monkeypatch.setattr(tokens, "settings", replace(settings, jwt_keys=f"{OLD},{NEW}"))
    assert tokens.decode_access_token(old_token)["sub"] == str(uid)
    assert jwt.get_unverified_header(tokens.issue_access_token(uid, sid, "web")[0])["kid"] == "k2026a"

    # Step 3: the new key signs; both keys verify during the overlap.
    monkeypatch.setattr(tokens, "settings", replace(settings, jwt_keys=f"{NEW},{OLD}"))
    new_token, _ = tokens.issue_access_token(uid, sid, "web")
    assert jwt.get_unverified_header(new_token)["kid"] == "k2026b"
    assert tokens.decode_access_token(old_token)["sid"] == str(sid)
    assert tokens.decode_access_token(new_token)["sid"] == str(sid)

    # Step 4: the old key is removed. Its tokens no longer verify; the new ones do.
    monkeypatch.setattr(tokens, "settings", replace(settings, jwt_keys=NEW))
    with pytest.raises(ApiError) as e:
        tokens.decode_access_token(old_token)
    assert e.value.status == 401
    assert tokens.decode_access_token(new_token)["sub"] == str(uid)


def test_a_token_with_an_unknown_or_forged_kid_is_refused(monkeypatch):
    monkeypatch.setattr(tokens, "settings", replace(settings, jwt_keys=NEW))
    uid, sid = uuid.uuid4(), uuid.uuid4()
    good, _ = tokens.issue_access_token(uid, sid, "web")
    claims = jwt.decode(good, options={"verify_signature": False})
    for kid, secret in (("nope", "b" * 40), ("k2026b", "x" * 40), (None, "b" * 40)):
        headers = {"kid": kid} if kid else {}
        forged = jwt.encode(claims, secret, algorithm=tokens.ALGORITHM, headers=headers)
        with pytest.raises(ApiError):
            tokens.decode_access_token(forged)


def test_the_api_under_test_runs_as_a_least_privilege_user(client):
    """conftest points the API at a login that is only a member of nivasgo_api, so the whole suite runs as
    production does."""
    from app.db import open_pool

    with open_pool().connection() as conn:
        row = conn.execute("""SELECT current_user AS u, r.rolsuper AS su, pg_has_role(current_user, 'nivasgo_api',
                                     'MEMBER') AS member FROM pg_roles r WHERE r.rolname = current_user""").fetchone()
    assert row == {"u": "nivasgo_api_tests", "su": False, "member": True}


def test_production_refuses_a_dotenv_file(tmp_path, monkeypatch):
    """Production secrets come from AWS Secrets Manager / SSM (injected by the task definition), never a file."""
    from app.config import check_production_settings

    prod = replace(settings, app_env="production")
    monkeypatch.chdir(tmp_path)
    assert not any(".env" in p for p in check_production_settings(prod))
    (tmp_path / ".env").write_text("APP_SECRET=x\n")
    assert any(".env" in p for p in check_production_settings(prod))


def test_the_audit_log_is_append_only_even_for_the_owner(db):
    db.execute("INSERT INTO audit_log (action, entity, entity_id) VALUES ('t.test', 'x', '1')")
    for sql in ("UPDATE audit_log SET action = 'changed'", "DELETE FROM audit_log"):
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute(sql)


def test_production_refuses_default_whatsapp_secrets():
    from app.config import check_production_settings

    for secret, token in (("change-me", "x" * 32), ("x" * 32, "change-me"), ("short", "x" * 32)):
        prod = replace(settings, app_env="production", wa_app_secret=secret, wa_verify_token=token)
        assert any(p.startswith("WA_") for p in check_production_settings(prod))
    ok = replace(settings, app_env="production", wa_app_secret="s" * 32, wa_verify_token="t" * 32)
    assert not any(p.startswith("WA_") for p in check_production_settings(ok))
