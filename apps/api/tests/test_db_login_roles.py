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


def test_apply_creates_members_with_verifiers(capsys):
    conn = psycopg.connect(TEST_DSN, autocommit=True)
    api_user, worker_user = (f"t_{uuid.uuid4().hex[:8]}_login" for _ in range(2))
    try:
        apply(conn, [(api_user, "pw-one-" + "x" * 30, "nivasgo_api"),
                     (worker_user, "pw-two-" + "y" * 30, "nivasgo_worker")])
        apply(conn, [(api_user, "pw-three-" + "z" * 30, "nivasgo_api")])  # idempotent, new password
        for user, group in ((api_user, "nivasgo_api"), (worker_user, "nivasgo_worker")):
            row = conn.execute(
                """SELECT r.rolcanlogin, r.rolsuper, a.rolpassword, pg_has_role(r.rolname, %s, 'MEMBER')
                   FROM pg_roles r JOIN pg_authid a ON a.rolname = r.rolname WHERE r.rolname = %s""",
                (group, user)).fetchone()
            assert row[0] and not row[1] and row[3]
            assert row[2].startswith("SCRAM-SHA-256$4096:")
        out = capsys.readouterr().out
        assert "pw-" not in out and "SCRAM" not in out  # names only
    finally:
        for user in (api_user, worker_user):
            conn.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(user)))
        conn.close()


def test_setup_then_deploys_without_the_master_even_after_its_password_changes():
    """As on RDS: a non-superuser master (CREATEROLE, CREATEDB) owns a new database. --setup hands it to the
    migration login; migrations and the login users then run as that login only. The master's password then
    changes (RDS rotation) and the next deploy still works, because nothing of ours uses it any more."""
    from psycopg.conninfo import make_conninfo

    from app.migrate import migrate
    from scripts.db_login_roles import setup

    tag = uuid.uuid4().hex[:8]
    master, migrator, db = f"t_master_{tag}", f"t_migrator_{tag}", f"t_setup_{tag}"
    api_user, worker_user = f"t_api_{tag}_login", f"t_worker_{tag}_login"
    su = psycopg.connect(TEST_DSN, autocommit=True)

    def dsn(user, password, dbname=db):
        return make_conninfo(TEST_DSN, dbname=dbname, user=user, password=password)

    try:
        su.execute(sql.SQL("CREATE ROLE {} LOGIN CREATEROLE CREATEDB PASSWORD 'master-one'").format(
            sql.Identifier(master)))
        su.execute(sql.SQL("CREATE DATABASE {} OWNER {}").format(sql.Identifier(db), sql.Identifier(master)))
        with psycopg.connect(make_conninfo(TEST_DSN, dbname=db), autocommit=True) as new_db:
            for ext in ("btree_gist", "pgcrypto", "postgis", "pg_trgm"):  # on RDS the master may do this itself
                new_db.execute(sql.SQL("CREATE EXTENSION IF NOT EXISTS {}").format(sql.Identifier(ext)))
        # What an RDS master may do itself, granted here because the test cluster's superuser made these first.
        su.execute(sql.SQL("GRANT SET ON PARAMETER nivasgo.environment TO {}").format(sql.Identifier(master)))
        for group in ("nivasgo_api", "nivasgo_worker", "nivasgo_reporting"):
            su.execute(sql.SQL("GRANT {} TO {} WITH ADMIN TRUE, INHERIT FALSE, SET FALSE").format(
                sql.Identifier(group), sql.Identifier(master)))

        with psycopg.connect(dsn(master, "master-one"), autocommit=True) as conn:
            setup(conn, migrator, "migrator-secret-" + "m" * 20, "staging")
            setup(conn, migrator, "migrator-secret-" + "m" * 20, "staging")  # idempotent

        def deploy():
            migrate(dsn(migrator, "migrator-secret-" + "m" * 20))
            with psycopg.connect(dsn(migrator, "migrator-secret-" + "m" * 20), autocommit=True) as conn:
                apply(conn, [(api_user, "api-secret-" + "a" * 20, "nivasgo_api"),
                             (worker_user, "worker-secret-" + "w" * 20, "nivasgo_worker")])

        deploy()
        su.execute(sql.SQL("ALTER ROLE {} PASSWORD 'master-two-rotated'").format(sql.Identifier(master)))
        deploy()  # the master's old password is not used anywhere

        with psycopg.connect(dsn(migrator, "migrator-secret-" + "m" * 20)) as conn:
            owners = {r[0] for r in conn.execute(
                """SELECT DISTINCT tableowner FROM pg_tables
                   WHERE schemaname = 'public' AND tablename <> 'spatial_ref_sys'""")}
            assert owners == {migrator}
            assert conn.execute("SELECT rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()[0] is False
            assert conn.execute("SELECT current_setting('nivasgo.environment', true)").fetchone()[0] == "staging"
        with psycopg.connect(dsn(api_user, "api-secret-" + "a" * 20)) as conn:
            assert conn.execute("SELECT pg_has_role(current_user, 'nivasgo_api', 'MEMBER')").fetchone()[0]
            conn.execute("SELECT count(*) FROM schema_migrations")
    finally:
        su.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(db)))
        su.execute(sql.SQL("REVOKE SET ON PARAMETER nivasgo.environment FROM {}").format(sql.Identifier(master)))
        for role in (api_user, worker_user, migrator, master):
            su.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(role)))
        su.close()


def test_setup_refuses_a_database_with_tables_of_another_owner():
    from scripts.db_login_roles import setup

    tag = uuid.uuid4().hex[:8]
    db, migrator = f"t_used_{tag}", f"t_migrator_{tag}"
    su = psycopg.connect(TEST_DSN, autocommit=True)
    try:
        su.execute(sql.SQL("CREATE DATABASE {}").format(sql.Identifier(db)))
        from psycopg.conninfo import make_conninfo
        with psycopg.connect(make_conninfo(TEST_DSN, dbname=db), autocommit=True) as conn:
            conn.execute("CREATE TABLE legacy (id int)")
            try:
                setup(conn, migrator, "p" * 30, "staging")
                raise AssertionError("setup should refuse")
            except SystemExit as e:
                assert "new database" in str(e)
    finally:
        su.execute(sql.SQL("DROP DATABASE IF EXISTS {} WITH (FORCE)").format(sql.Identifier(db)))
        su.execute(sql.SQL("DROP ROLE IF EXISTS {}").format(sql.Identifier(migrator)))
        su.close()
