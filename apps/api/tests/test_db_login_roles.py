"""scripts/db_login_roles.py: login users are created with a SCRAM verifier (never a text password in the DDL,
which RDS logs), join their group role, and the database gets nivasgo.environment."""
import base64
import uuid

import psycopg
from psycopg import sql

from scripts.db_login_roles import apply, scram_verifier
from tests.conftest import TEST_DSN


def test_verifier_matches_what_postgres_computes():
    conn = psycopg.connect(TEST_DSN, autocommit=True)
    user = f"t_{uuid.uuid4().hex[:8]}_login"
    try:
        conn.execute(sql.SQL("CREATE ROLE {} LOGIN PASSWORD 'correct horse battery'").format(sql.Identifier(user)))
        stored = conn.execute("SELECT rolpassword FROM pg_authid WHERE rolname = %s", (user,)).fetchone()[0]
        method, rest = stored.split("$", 1)
        iterations, salt_b64 = rest.split("$")[0].split(":")
        assert method == "SCRAM-SHA-256"
        ours = scram_verifier("correct horse battery", base64.b64decode(salt_b64), int(iterations))
        assert ours == stored
    finally:
        conn.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(user)))
        conn.close()


def test_apply_creates_members_with_verifiers_and_sets_environment(capsys):
    conn = psycopg.connect(TEST_DSN, autocommit=True)
    api_user, worker_user = (f"t_{uuid.uuid4().hex[:8]}_login" for _ in range(2))
    try:
        apply(conn, [(api_user, "pw-one-" + "x" * 30, "nivasgo_api"),
                     (worker_user, "pw-two-" + "y" * 30, "nivasgo_worker")], "staging")
        apply(conn, [(api_user, "pw-three-" + "z" * 30, "nivasgo_api")], "staging")  # idempotent, new password
        for user, group in ((api_user, "nivasgo_api"), (worker_user, "nivasgo_worker")):
            row = conn.execute(
                """SELECT r.rolcanlogin, r.rolsuper, a.rolpassword, pg_has_role(r.rolname, %s, 'MEMBER')
                   FROM pg_roles r JOIN pg_authid a ON a.rolname = r.rolname WHERE r.rolname = %s""",
                (group, user)).fetchone()
            assert row[0] and not row[1] and row[3]
            assert row[2].startswith("SCRAM-SHA-256$4096:")
        setting = conn.execute(
            """SELECT unnest(s.setconfig) FROM pg_db_role_setting s JOIN pg_database d ON d.oid = s.setdatabase
               WHERE d.datname = current_database() AND s.setrole = 0""").fetchall()
        assert ("nivasgo.environment=staging",) in setting
        out = capsys.readouterr().out
        assert "pw-" not in out and "SCRAM" not in out  # names only
    finally:
        for user in (api_user, worker_user):
            conn.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(user)))
        conn.execute(sql.SQL("ALTER DATABASE {} RESET nivasgo.environment").format(
            sql.Identifier(conn.info.dbname)))
        conn.close()
