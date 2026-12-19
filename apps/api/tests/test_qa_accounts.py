"""scripts/qa_accounts.py: QA accounts are verified and granted only when they were just signed up."""
import psycopg
import pytest
from psycopg.rows import dict_row

from scripts.qa_accounts import setup
from tests.conftest import TEST_DSN, make_user

EMAILS = {"admin": "qa-admin@example.com", "owner": "qa-owner@example.com", "tenant": "qa-tenant@example.com"}


def accounts(db, age_hours=0):
    for i, (role, email) in enumerate(EMAILS.items()):
        uid = make_user(db, f"+91900094710{i}", role.title(), email=False)["id"]
        db.execute("UPDATE users SET email = %s, created_at = now() - make_interval(hours => %s) WHERE id = %s",
                   (email, age_hours, uid))
    db.execute("INSERT INTO operators (name, phone, language) VALUES ('QA Test Homes', '+919000947199', 'en')")


def run():
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        out = setup(conn, operator="QA Test Homes", **EMAILS)
        conn.commit()
        return out


def roles(db, email):
    return [r[0] for r in db.execute("""SELECT g.role::text FROM role_grants g JOIN users u ON u.id = g.user_id
                                         WHERE u.email = %s AND g.revoked_at IS NULL ORDER BY 1""", (email,))]


def test_verifies_and_grants_once(db):
    accounts(db)
    assert run() == (3, 2)
    assert run() == (0, 0)  # idempotent
    assert db.execute("SELECT count(*) FROM users WHERE email = ANY(%s) AND email_verified_at IS NOT NULL",
                      (list(EMAILS.values()),)).fetchone()[0] == 3
    assert "platform_admin" in roles(db, EMAILS["admin"])
    assert "owner" in roles(db, EMAILS["owner"])
    assert not {"platform_admin", "owner"} & set(roles(db, EMAILS["tenant"]))


def test_refuses_an_old_unverified_account(db):
    accounts(db, age_hours=7)  # someone else's sign-up with that address, hours earlier
    with pytest.raises(SystemExit):
        run()
    assert "platform_admin" not in roles(db, EMAILS["admin"])


def test_demo_payee_name_becomes_the_owners_name(db):
    from app import upi_ids

    accounts(db)
    db.execute("UPDATE users SET name = 'Anil Rao' WHERE email = %s", (EMAILS["owner"],))
    op = db.execute("SELECT id FROM operators WHERE name = 'QA Test Homes'").fetchone()[0]
    seed_owner = db.execute("SELECT id FROM users WHERE email = %s", (EMAILS["owner"],)).fetchone()[0]
    admin = db.execute("SELECT id FROM users WHERE email = %s", (EMAILS["admin"],)).fetchone()[0]
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:  # the seed's payee, as in scripts/seed.py
        row = upi_ids.add(conn, op, None, "ramesh.demo@nivasgo", "Ramesh Kumar", seed_owner)
        upi_ids.mark_matches(conn, row["id"], admin)
        conn.commit()
    run()
    rows = db.execute("""SELECT upi_id, upi_name FROM operator_upi_ids
                         WHERE operator_id = %s AND status = 'active'""", (op,)).fetchall()
    assert rows == [("ramesh.demo@nivasgo", "Anil Rao")]  # the demo handle stays; only the name changes
    run()  # idempotent: nothing more is added
    assert db.execute("SELECT count(*) FROM operator_upi_ids WHERE operator_id = %s", (op,)).fetchone()[0] == 2
