"""QA only: make Srini's three QA accounts usable (docs/adr/0036; Srini, 17 Dec 2026).

The accounts are created first through the real sign-up (POST /v1/auth/signup) from Srini's PC, with passwords that
exist only in his .local/qa-accounts.txt. This script then, on the QA box:
  - marks their emails verified (pre-verified test accounts),
  - grants platform_admin to the admin account,
  - makes the owner account an owner of one demo operator (default "Sri Sai Hostels").
It never creates an account or touches a password, refuses anywhere but QA (APP_ENV=staging) and local development,
and refuses an unverified account older than 6 hours (an address someone else signed up with earlier).
Prints counts only, never an address.

    python -m scripts.qa_accounts --admin a@x --owner o@x --tenant t@x [--operator "Sri Sai Hostels"]
"""
import argparse
import sys

import psycopg
from psycopg.rows import dict_row

from app import upi_ids
from app.auth import audit
from app.config import settings

FRESH_HOURS = 6


def _account(conn: psycopg.Connection, email: str) -> dict:
    row = conn.execute(
        """SELECT id, email_verified_at, created_at > now() - make_interval(hours => %s) AS fresh
           FROM users WHERE email = %s AND active FOR UPDATE""", (FRESH_HOURS, email.strip().lower())).fetchone()
    if row is None:
        sys.exit("an account is missing: sign it up first (POST /v1/auth/signup)")
    if row["email_verified_at"] is None and not row["fresh"]:
        sys.exit("an unverified account is older than 6 hours: not ours, nothing written")
    return row


def _grant(conn: psycopg.Connection, user_id, role: str, operator_id) -> bool:
    if conn.execute("""SELECT 1 FROM role_grants WHERE user_id = %s AND role = %s
                         AND operator_id IS NOT DISTINCT FROM %s AND revoked_at IS NULL""",
                    (user_id, role, operator_id)).fetchone():
        return False
    grant = conn.execute("INSERT INTO role_grants (user_id, role, operator_id) VALUES (%s, %s, %s) RETURNING id",
                         (user_id, role, operator_id)).fetchone()
    audit(conn, None, "role_grant.create", "role_grant", str(grant["id"]),
          {"user_id": str(user_id), "role": role, "via": "scripts.qa_accounts"})
    return True


def setup(conn: psycopg.Connection, *, admin: str, owner: str, tenant: str, operator: str) -> tuple[int, int]:
    """Verify the three accounts' emails and add the admin and owner grants (idempotent). Returns (verified, grants)."""
    accounts = {k: _account(conn, e) for k, e in (("admin", admin), ("owner", owner), ("tenant", tenant))}
    op = conn.execute("SELECT id FROM operators WHERE name = %s", (operator,)).fetchone()
    if op is None:
        sys.exit("operator not found: run the QA seed first")
    verified = 0
    for acc in accounts.values():
        if acc["email_verified_at"] is None:
            conn.execute("UPDATE users SET email_verified_at = now() WHERE id = %s", (acc["id"],))
            audit(conn, None, "account.email_verified", "user", str(acc["id"]), {"via": "scripts.qa_accounts"})
            verified += 1
    new = _grant(conn, accounts["admin"]["id"], "platform_admin", None)
    new += _grant(conn, accounts["owner"]["id"], "owner", op["id"])
    _payee_is_owner(conn, op["id"], accounts["owner"]["id"], accounts["admin"]["id"])
    return verified, new


def _payee_is_owner(conn: psycopg.Connection, operator_id, owner_id, admin_id) -> None:
    """The demo operator's active UPI ID shows the seed's payee ("Ramesh Kumar"); a QA owner must see their own name.
    A UPI ID row never changes, so the same demo UPI ID is added again under that name and checked by the QA admin."""
    name = conn.execute("SELECT name FROM users WHERE id = %s", (owner_id,)).fetchone()["name"]
    live = conn.execute("""SELECT upi_id, upi_name FROM operator_upi_ids
                           WHERE operator_id = %s AND property_id IS NULL AND status = 'active'""",
                        (operator_id,)).fetchone()
    if live is None or not name or live["upi_name"] == name:
        return
    if not live["upi_id"].lower().endswith(".demo@nivasgo"):  # QA demo data only: never a real UPI ID
        return
    row = upi_ids.add(conn, operator_id, None, live["upi_id"], name, owner_id)
    upi_ids.mark_matches(conn, row["id"], admin_id)
    print("qa_accounts: the demo UPI ID's payee name now matches the QA owner")


def main() -> None:
    ap = argparse.ArgumentParser()
    ap.add_argument("--admin", required=True)
    ap.add_argument("--owner", required=True)
    ap.add_argument("--tenant", required=True)
    ap.add_argument("--operator", default="Sri Sai Hostels")
    a = ap.parse_args()
    if settings.app_env not in ("staging", "development"):
        sys.exit("qa_accounts runs only on QA (APP_ENV=staging) or local development")
    with psycopg.connect(settings.database_url, row_factory=dict_row) as conn:
        verified, new = setup(conn, admin=a.admin, owner=a.owner, tenant=a.tenant, operator=a.operator)
        conn.commit()
    print(f"qa_accounts: {verified} email(s) verified, {new} grant(s) added")


if __name__ == "__main__":
    main()
