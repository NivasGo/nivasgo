"""Onboard an operator (its owner), or the first platform admin. They then log in with phone OTP;
the person accepts the terms at first login. Every grant is audit-logged.

    python -m scripts.bootstrap --operator "Sri Sai Hostels" --owner "Ramesh" --phone +919876543210
    python -m scripts.bootstrap --admin --owner "Srini" --phone +919000000000

Later grants (wardens, staff, other platform roles) go through POST /v1/role-grants.
"""
import argparse

import psycopg
from psycopg.rows import dict_row

from app.auth import audit
from app.config import require_startup_settings, settings


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--operator")
    ap.add_argument("--owner", required=True, help="person's name")
    ap.add_argument("--phone", required=True)
    ap.add_argument("--language", default="te", choices=["te", "en"])
    ap.add_argument("--admin", action="store_true", help="grant platform_admin instead of owner")
    a = ap.parse_args()

    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        op_id = None
        if not a.admin:
            op_id = conn.execute(
                "INSERT INTO operators (name, phone, language) VALUES (%s, %s, %s) RETURNING id",
                (a.operator or a.owner, a.phone, a.language)).fetchone()["id"]
        user = conn.execute("SELECT id FROM users WHERE phone = %s", (a.phone,)).fetchone() or conn.execute(
            "INSERT INTO users (phone, name, language) VALUES (%s, %s, %s) RETURNING id",
            (a.phone, a.owner, a.language)).fetchone()
        role = "platform_admin" if a.admin else "owner"
        grant = conn.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, %s, %s) RETURNING id",
                             (user["id"], role, op_id)).fetchone()
        audit(conn, None, "role_grant.create", "role_grant", str(grant["id"]),
              {"user_id": str(user["id"]), "role": role, "via": "scripts.bootstrap"})
    print(f"operator_id={op_id}\nuser_id={user['id']}\nrole={role}\nLog in with phone OTP as {a.phone}.")


if __name__ == "__main__":
    require_startup_settings("bootstrap")
    main()
