"""Onboard an operator (its owner), or the first platform admin. Every grant is audit-logged.

    python -m scripts.bootstrap --operator "Sri Sai Hostels" --owner "Ramesh" --phone +919000443210 --email r@x.in
    python -m scripts.bootstrap --admin --owner "Srini" --phone +919000000000 --email srini@x.in

They sign in with email + password (docs/adr/0036): the email given here counts as verified (the operator vouches
for it), and the person sets a password with "Forgot password?" (a link to that inbox). The mobile is a contact.
On local and CI stacks only, --email may be left out (demo<number>@example.com, as the seed does) and the password
is SEED_DEMO_PASSWORD when it is set (production refuses that variable at startup).

Later grants (wardens, staff, other platform roles) go through POST /v1/role-grants.
"""
import argparse
import os

import psycopg
from psycopg.rows import dict_row

from app.auth import audit
from app.config import require_startup_settings, settings
from app.security import passwords


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--operator")
    ap.add_argument("--owner", required=True, help="person's name")
    ap.add_argument("--phone", required=True, help="mobile, a contact (not verified)")
    ap.add_argument("--email", help="the login (counts as verified); required in production")
    ap.add_argument("--language", default="te", choices=["te", "en"])
    ap.add_argument("--admin", action="store_true", help="grant platform_admin instead of owner")
    a = ap.parse_args()
    if not a.email and settings.is_production:
        ap.error("--email is required: people sign in with their email")
    email = (a.email or f"demo{a.phone.removeprefix('+91')}@example.com").strip().lower()
    demo_password = None if settings.is_production else os.environ.get("SEED_DEMO_PASSWORD") or None

    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        op_id = None
        if not a.admin:
            op_id = conn.execute(
                "INSERT INTO operators (name, phone, language) VALUES (%s, %s, %s) RETURNING id",
                (a.operator or a.owner, a.phone, a.language)).fetchone()["id"]
        user = conn.execute("SELECT id FROM users WHERE email = %s", (email,)).fetchone() or conn.execute(
            """INSERT INTO users (phone, name, language, email, email_verified_at, password_hash, password_changed_at)
               VALUES (%s, %s, %s, %s, now(), %s, CASE WHEN %s THEN now() END) RETURNING id""",
            (a.phone, a.owner, a.language, email, passwords.hash_password(demo_password) if demo_password else None,
             demo_password is not None)).fetchone()
        role = "platform_admin" if a.admin else "owner"
        grant = conn.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, %s, %s) RETURNING id",
                             (user["id"], role, op_id)).fetchone()
        audit(conn, None, "role_grant.create", "role_grant", str(grant["id"]),
              {"user_id": str(user["id"]), "role": role, "via": "scripts.bootstrap"})
    print(f"operator_id={op_id}\nuser_id={user['id']}\nrole={role}\nLog in with email + password as {email}"
          + ("." if demo_password else " (set the password with \"Forgot password?\")."))


if __name__ == "__main__":
    require_startup_settings("bootstrap")
    main()
