"""scripts/bootstrap.py: a role goes only to an account that proved its email (docs/adr/0036)."""
import psycopg
import pytest
from psycopg.rows import dict_row

from scripts.bootstrap import UnverifiedAccount, onboard
from tests.conftest import TEST_DSN, make_user

ARGS = {"phone": "+919000947001", "name": "Ramesh", "language": "en", "operator": "Sri Sai Hostels",
        "demo_password": None}


def run(email, admin=False):
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        return onboard(conn, email=email, admin=admin, **ARGS)


def grants(db, email):
    return [r[0] for r in db.execute("""SELECT g.role FROM role_grants g JOIN users u ON u.id = g.user_id
                                         WHERE u.email = %s ORDER BY g.role""", (email,))]


@pytest.mark.parametrize("admin", [False, True])
def test_refuses_an_existing_account_whose_email_is_not_verified(db, admin):
    uid = make_user(db, "+919000947002", "Someone", email=False)["id"]
    db.execute("UPDATE users SET email = 'ramesh@example.com' WHERE id = %s", (uid,))  # typed, never proved
    operators = db.execute("SELECT count(*) FROM operators").fetchone()[0]
    with pytest.raises(UnverifiedAccount):
        run("ramesh@example.com", admin=admin)
    assert grants(db, "ramesh@example.com") == []
    assert db.execute("SELECT count(*) FROM operators").fetchone()[0] == operators  # nothing written


def test_grants_to_a_verified_account_or_a_new_one(db):
    make_user(db, "+919000947003", "Ramesh", email="ramesh@example.com")
    op_id, _, role = run("ramesh@example.com")
    assert role == "owner" and op_id is not None and "owner" in grants(db, "ramesh@example.com")
    _, uid, role = run("new.admin@example.com", admin=True)
    assert role == "platform_admin" and grants(db, "new.admin@example.com") == ["platform_admin"]
    row = db.execute("SELECT email_verified_at, password_hash FROM users WHERE id = %s", (uid,)).fetchone()
    assert row[0] is not None and row[1] is None
