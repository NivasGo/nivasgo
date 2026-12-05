"""Database login users for staging and production (docs/runbooks/database-roles.md).

    python -m scripts.db_login_roles --setup   # ONCE per new database, before the first migration
    python -m scripts.db_login_roles           # after every migration: the api and worker login users

The schema is owned by a dedicated migration login, `nivasgo_migrator` (the user in MIGRATION_DATABASE_URL),
not by the RDS master user. RDS manages and rotates the master password on its own
(manage_master_user_password); only `--setup` ever uses it, once per database.

--setup connects as the master user (SETUP_DATABASE_URL, or DB_MASTER_USER + DB_MASTER_PASSWORD on the host
and database of MIGRATION_DATABASE_URL) and:
  - sets nivasgo.environment = APP_ENV on the database (only the master may: Postgres 16 custom parameter);
  - creates the extensions the migrations need (they need the master's rights on RDS);
  - creates the migration login (LOGIN CREATEROLE, never SUPERUSER) with the password from MIGRATION_DATABASE_URL;
  - makes it the owner of the database (and so of schema public), refusing if tables already belong to
    someone else: it is for a new, empty database;
  - lets it administer group and login roles that already exist (none on a new database).

The default mode connects as the migration login and creates or updates `nivasgo_api_login` and
`nivasgo_worker_login` (API_DATABASE_URL, WORKER_DATABASE_URL) as members of nivasgo_api / nivasgo_worker,
and nothing else.

Every password reaches Postgres only as a SCRAM-SHA-256 verifier computed here, never as text: RDS logs every
DDL statement (log_statement = ddl). Idempotent. Prints user names only.
"""
import argparse
import base64
import hashlib
import hmac
import os
import secrets
import sys
from urllib.parse import quote, unquote, urlsplit, urlunsplit

import psycopg
from psycopg import sql

LOGINS = (("API_DATABASE_URL", "nivasgo_api"), ("WORKER_DATABASE_URL", "nivasgo_worker"))
GROUP_ROLES = ("nivasgo_api", "nivasgo_worker", "nivasgo_reporting")
EXTENSIONS = ("btree_gist", "pgcrypto", "postgis", "pg_trgm")  # every CREATE EXTENSION in db/migrations
SCRAM_ITERATIONS = 4096  # Postgres's default (scram_iterations)


def scram_verifier(password: str, salt: bytes | None = None, iterations: int = SCRAM_ITERATIONS) -> str:
    """The verifier Postgres stores for a SCRAM-SHA-256 password (RFC 5802/7677), as `ALTER ROLE` accepts it."""
    salt = salt if salt is not None else secrets.token_bytes(16)
    salted = hashlib.pbkdf2_hmac("sha256", password.encode("utf-8"), salt, iterations)
    stored_key = hashlib.sha256(hmac.new(salted, b"Client Key", "sha256").digest()).digest()
    server_key = hmac.new(salted, b"Server Key", "sha256").digest()

    def b64(b: bytes) -> str:
        return base64.b64encode(b).decode("ascii")

    return f"SCRAM-SHA-256${iterations}:{b64(salt)}${b64(stored_key)}:{b64(server_key)}"


def credentials(url: str, name: str, suffix: str = "_login") -> tuple[str, str]:
    parts = urlsplit(url)
    if not parts.username or not parts.password:
        sys.exit(f"{name} must be a postgresql:// URL with a user and a password")
    user = unquote(parts.username)
    if suffix and not user.endswith(suffix):
        sys.exit(f"{name}: the user must end in {suffix!r}, not {user!r}")
    return user, unquote(parts.password)


def set_login(conn: psycopg.Connection, user: str, password: str, createrole: bool = False) -> None:
    """Create the role if needed, then set LOGIN (+ CREATEROLE for the migrator) and the password verifier."""
    if not conn.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (user,)).fetchone():
        conn.execute(sql.SQL("CREATE ROLE {} LOGIN").format(sql.Identifier(user)))
    statement = "ALTER ROLE {} LOGIN CREATEROLE PASSWORD {}" if createrole else "ALTER ROLE {} LOGIN PASSWORD {}"
    conn.execute(sql.SQL(statement).format(sql.Identifier(user), sql.Literal(scram_verifier(password))))


def has_admin(conn: psycopg.Connection, member: str, role: str) -> bool:
    return bool(conn.execute(
        """SELECT 1 FROM pg_auth_members a JOIN pg_roles r ON r.oid = a.roleid JOIN pg_roles m ON m.oid = a.member
           WHERE r.rolname = %s AND m.rolname = %s AND a.admin_option""", (role, member)).fetchone())


def setup(conn: psycopg.Connection, migrator: str, migrator_password: str, app_env: str) -> None:
    """As the master user, on a new database: extensions, nivasgo.environment, the migration login, ownership."""
    db = conn.info.dbname
    # Before the database changes hands: Postgres 16 lets only a superuser (or a role granted SET on the
    # parameter) store a custom setting on a database, so the owner-to-be could not do it later.
    try:
        conn.execute(sql.SQL("ALTER DATABASE {} SET nivasgo.environment = {}").format(
            sql.Identifier(db), sql.Literal(app_env)))
    except psycopg.errors.InsufficientPrivilege:
        sys.exit(f"{conn.info.user} may not set nivasgo.environment on {db}: run --setup as a user that can "
                 "(superuser, or GRANT SET ON PARAMETER nivasgo.environment)")
    for ext in EXTENSIONS:
        conn.execute(sql.SQL("CREATE EXTENSION IF NOT EXISTS {}").format(sql.Identifier(ext)))
    # Only CREATEROLE: on RDS the master may not even mention SUPERUSER/BYPASSRLS, and new roles have neither.
    set_login(conn, migrator, migrator_password, createrole=True)
    if conn.execute("SELECT rolsuper OR rolbypassrls FROM pg_roles WHERE rolname = %s", (migrator,)).fetchone()[0]:
        sys.exit(f"{migrator} must not be a superuser or bypass row security")
    me, superuser = conn.execute("SELECT current_user, rolsuper FROM pg_roles WHERE rolname = current_user").fetchone()
    if not superuser:  # the RDS master may hand the database over only as a member of the new owner
        conn.execute(sql.SQL("GRANT {} TO {}").format(sql.Identifier(migrator), sql.Identifier(me)))
    foreign = conn.execute(
        """SELECT count(*) FROM pg_class c JOIN pg_namespace n ON n.oid = c.relnamespace
           WHERE n.nspname = 'public' AND c.relkind IN ('r', 'p', 'v', 'm', 'S')
             AND pg_get_userbyid(c.relowner) <> %s
             AND NOT EXISTS (SELECT 1 FROM pg_depend d WHERE d.objid = c.oid AND d.deptype = 'e')""",
        (migrator,)).fetchone()[0]
    if foreign:
        sys.exit(f"--setup is for a new database: {foreign} relations in public belong to another user")
    conn.execute(sql.SQL("ALTER DATABASE {} OWNER TO {}").format(sql.Identifier(db), sql.Identifier(migrator)))
    owner = conn.execute("SELECT pg_get_userbyid(nspowner) FROM pg_namespace WHERE nspname = 'public'").fetchone()[0]
    if owner not in (migrator, "pg_database_owner"):
        conn.execute(sql.SQL("ALTER SCHEMA public OWNER TO {}").format(sql.Identifier(migrator)))
    existing = [r[0] for r in conn.execute(
        "SELECT rolname FROM pg_roles WHERE rolname = ANY(%s) OR rolname LIKE 'nivasgo\\_%%\\_login'",
        (list(GROUP_ROLES),)).fetchall() if r[0] != migrator]
    for role in existing:
        if not has_admin(conn, migrator, role):
            conn.execute(sql.SQL("GRANT {} TO {} WITH ADMIN TRUE, INHERIT FALSE, SET FALSE").format(
                sql.Identifier(role), sql.Identifier(migrator)))
    print(f"setup: {migrator} owns database {db}; extensions {', '.join(EXTENSIONS)}; "
          f"nivasgo.environment = {app_env}")


def apply(conn: psycopg.Connection, logins: list[tuple[str, str, str]]) -> None:
    """As the migration login (schema owner). logins: (user, password, group role)."""
    for user, password, group in logins:
        set_login(conn, user, password)
        conn.execute(sql.SQL("GRANT {} TO {}").format(sql.Identifier(group), sql.Identifier(user)))
        print(f"login user {user}: ok (member of {group})")


def master_url(migration_url: str) -> str:
    """SETUP_DATABASE_URL, or the master user/password (the RDS-managed secret) on the migration URL's host."""
    if os.environ.get("SETUP_DATABASE_URL"):
        return os.environ["SETUP_DATABASE_URL"]
    password = os.environ.get("DB_MASTER_PASSWORD")
    if not password:
        sys.exit("--setup needs SETUP_DATABASE_URL, or DB_MASTER_PASSWORD (and DB_MASTER_USER)")
    user = os.environ.get("DB_MASTER_USER", "nivasgo_owner")
    p = urlsplit(migration_url)
    netloc = f"{quote(user, safe='')}:{quote(password, safe='')}@{p.hostname}" + (f":{p.port}" if p.port else "")
    return urlunsplit((p.scheme, netloc, p.path, p.query, p.fragment))


def main() -> None:
    ap = argparse.ArgumentParser(description="Database login users (docs/runbooks/database-roles.md)")
    ap.add_argument("--setup", action="store_true", help="once per new database, as the master user")
    a = ap.parse_args()
    app_env = os.environ.get("APP_ENV", "")
    if app_env not in ("staging", "production"):
        sys.exit("APP_ENV must be staging or production (local dev and tests use the superuser)")
    migration_url = os.environ.get("MIGRATION_DATABASE_URL")
    if not migration_url:
        sys.exit("MIGRATION_DATABASE_URL (the migration login, schema owner) is required")
    migrator, migrator_password = credentials(migration_url, "MIGRATION_DATABASE_URL", suffix="")
    if a.setup:
        with psycopg.connect(master_url(migration_url), autocommit=True, connect_timeout=10) as conn:
            setup(conn, migrator, migrator_password, app_env)
        return
    logins = [(*credentials(os.environ.get(var, ""), var), group) for var, group in LOGINS]
    with psycopg.connect(migration_url, autocommit=True, connect_timeout=10) as conn:
        apply(conn, logins)


if __name__ == "__main__":
    main()
