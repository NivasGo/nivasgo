"""Create or update the database login users as the schema owner (docs/runbooks/database-roles.md).

    python -m scripts.db_login_roles

Run after the migrations (which create the group roles): by the staging box's `db-roles` step on every deploy,
and on AWS as the migrate task with this command (launch-plan.md). Reads:

    MIGRATION_DATABASE_URL   the schema owner's URL (connects with it)
    API_DATABASE_URL         nivasgo_api_login's URL: its user and password are set, member of nivasgo_api
    WORKER_DATABASE_URL      nivasgo_worker_login's URL: likewise, member of nivasgo_worker
    APP_ENV                  staging | production, written to the database setting nivasgo.environment

Passwords go to Postgres only as SCRAM-SHA-256 verifiers computed here, never as text: RDS logs every DDL
statement (log_statement = ddl), so `ALTER ROLE ... PASSWORD '<text>'` would put the password in CloudWatch.
Idempotent. Prints user names only.
"""
import base64
import hashlib
import hmac
import os
import secrets
import sys
from urllib.parse import unquote, urlsplit

import psycopg
from psycopg import sql

LOGINS = (("API_DATABASE_URL", "nivasgo_api"), ("WORKER_DATABASE_URL", "nivasgo_worker"))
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


def login_from(url_var: str) -> tuple[str, str]:
    url = os.environ.get(url_var, "")
    parts = urlsplit(url)
    if not parts.username or not parts.password:
        sys.exit(f"{url_var} must be a postgresql:// URL with a user and a password")
    user = unquote(parts.username)
    if not user.endswith("_login"):
        sys.exit(f"{url_var}: the user must be a *_login user, not {user!r}")
    return user, unquote(parts.password)


def apply(conn: psycopg.Connection, logins: list[tuple[str, str, str]], app_env: str) -> None:
    """logins: (user, password, group role)."""
    for user, password, group in logins:
        if not conn.execute("SELECT 1 FROM pg_roles WHERE rolname = %s", (user,)).fetchone():
            conn.execute(sql.SQL("CREATE ROLE {} LOGIN").format(sql.Identifier(user)))
        conn.execute(sql.SQL("GRANT {} TO {}").format(sql.Identifier(group), sql.Identifier(user)))
        conn.execute(sql.SQL("ALTER ROLE {} LOGIN PASSWORD {}").format(
            sql.Identifier(user), sql.Literal(scram_verifier(password))))
        print(f"login user {user}: ok (member of {group})")
    conn.execute(sql.SQL("ALTER DATABASE {} SET nivasgo.environment = {}").format(
        sql.Identifier(conn.info.dbname), sql.Literal(app_env)))
    print(f"nivasgo.environment = {app_env}")


def main() -> None:
    app_env = os.environ.get("APP_ENV", "")
    if app_env not in ("staging", "production"):
        sys.exit("APP_ENV must be staging or production (local dev and tests use the superuser)")
    owner_url = os.environ.get("MIGRATION_DATABASE_URL")
    if not owner_url:
        sys.exit("MIGRATION_DATABASE_URL (the schema owner) is required")
    logins = [(*login_from(var), group) for var, group in LOGINS]
    with psycopg.connect(owner_url, autocommit=True, connect_timeout=10) as conn:
        apply(conn, logins, app_env)


if __name__ == "__main__":
    main()
