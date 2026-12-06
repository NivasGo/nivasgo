"""Money book integrity (Srini's blocker, 2026-12-06; migration 054): one source of truth for cash and bank.

Every figure comes from book_balance(): each row's "after", Cash & bank's "book says", a cash count's "book says"
and Today. On the demo seed, for every day of Ashoka Men's PG's book, the last row of the day equals that day's
balance, cash never goes below ₹0, cash counts match the book at the moment they were saved, and Ramu's advance
and recovery add up. A cash expense that would take cash below ₹0 is refused with the would-be figure unless the
person confirms it."""
from datetime import date, timedelta

import psycopg
from psycopg.rows import dict_row

from app import book
from tests.conftest import TEST_DSN, make_user
from tests.test_money_book import cat, rows, summary


def _seed():
    import scripts.seed as seed

    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        seed.sync_templates(conn)
        seed.seed_pricing(conn)
        seed.seed(conn, with_photos=False)
        conn.commit()


def test_every_seeded_day_the_rows_and_cash_and_bank_agree(client, db):
    _seed()
    prop, op = db.execute("SELECT id, operator_id FROM properties WHERE name = 'Ashoka Men''s PG'").fetchone()
    h = make_user(db, "+919000300001", "Balance Check", [("owner", op)])["h"]
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        start = conn.execute("SELECT min(as_of) AS d FROM book_openings WHERE property_id = %s",
                             (prop,)).fetchone()["d"]
        today = book.today_ist()
        assert start is not None and start < today - timedelta(days=30)
        checked = 0
        day = start
        while day <= today:
            bal = book.balances(conn, [prop], day)
            assert bal["cash"]["balance_paise"] >= 0, f"cash below ₹0 on {day}: {bal['cash']['balance_paise']}"
            day_rows = rows(client, h, str(prop), start=str(day), end=str(day))
            for account in ("cash", "bank"):
                last = next((r for r in day_rows if r["account"] == account and r["moves_balance"]), None)
                if last is not None:  # newest first: the first row of the account is its last of the day
                    assert last["balance_after_paise"] == bal[account]["balance_paise"], (day, account)
                    checked += 1
            day += timedelta(days=1)
        assert checked > 30  # the walk found rows (PLAYBOOK rule 25)
        # Today on Cash & bank and on the owner's Today: the same figure.
        s = summary(client, h, str(prop))
        assert s["cash"]["balance_paise"] == book.balances(conn, [prop], today)["cash"]["balance_paise"]
        t = client.get("/v1/owner/today", headers=h, params={"property_id": str(prop)})
        assert t.status_code == 200, t.text
        assert t.json()["money"]["cash_expected_paise"] == s["cash"]["balance_paise"]
        # Cash counts: "book says" is the book at the moment of the count, and mostly matches the drawer.
        counts = client.get("/v1/book/cash-counts", headers=h, params={"property_id": str(prop)}).json()
        assert len(counts) == 5
        for c in counts:
            at = conn.execute("SELECT created_at FROM cash_counts WHERE id = %s", (c["id"],)).fetchone()["created_at"]
            assert c["expected_paise"] == book.cash_expected(conn, prop, date.fromisoformat(c["counted_on"]), at)
            assert abs(c["difference_paise"]) <= 20000
        # Ramu's advance: ₹2,000 given, ₹1,000 held back from this month's salary, ₹1,000 still to recover.
        ramu = conn.execute("""SELECT a.outstanding_paise FROM staff_members m
                               JOIN staff_advances a ON a.staff_member_id = m.id
                               WHERE m.property_id = %s AND m.name = 'Ramu'""", (prop,)).fetchone()
        assert ramu["outstanding_paise"] == 100000


def test_a_cash_expense_below_zero_asks_first(client, db, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    groceries = cat(client, h, "groceries")
    body = {"property_id": pid, "direction": "out", "amount_paise": 150000, "method": "cash",
            "category_id": groceries}
    # No cash opening yet: the book doesn't know the drawer, so no warning.
    assert client.post("/v1/book/entries", headers=h, json=body).status_code == 201
    today = book.today_ist()
    assert client.post("/v1/book/openings", headers=h, json={
        "property_id": pid, "account": "cash", "amount_paise": 200000, "as_of": str(today)}).status_code == 201
    r = client.post("/v1/book/entries", headers=h, json=body | {"amount_paise": 250000})
    assert r.status_code == 409 and r.json()["code"] == "book_cash_negative"
    assert r.json()["counts"]["cash_would_be_paise"] == -200000  # ₹2,000 − ₹1,500 − ₹2,500
    # Paid from the bank instead: no question. Or saved anyway, on purpose.
    assert client.post("/v1/book/entries", headers=h, json=body | {"amount_paise": 250000,
                                                                   "method": "upi"}).status_code == 201
    assert client.post("/v1/book/entries", headers=h, json=body | {"amount_paise": 250000,
                                                                   "confirm_negative_cash": True}).status_code == 201
    assert summary(client, h, pid)["cash"]["balance_paise"] == -200000
    # Income in cash never asks.
    assert client.post("/v1/book/entries", headers=h, json=body | {"direction": "in", "category_id": cat(
        client, h, "laundry")}).status_code == 201


def test_rows_after_and_balances_use_the_opening_of_their_own_day(client, db, world, girls_pg):
    """An opening applies from its day on; days before it keep the older opening (rows and Cash & bank alike)."""
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    today = book.today_ist()
    early, late = today - timedelta(days=10), today - timedelta(days=3)
    for as_of, rupees in ((early, 1000), (late, 5000)):
        assert client.post("/v1/book/openings", headers=h, json={
            "property_id": pid, "account": "cash", "amount_paise": rupees * 100,
            "as_of": str(as_of)}).status_code == 201
    groceries = cat(client, h, "groceries")
    for d in (early + timedelta(days=1), late + timedelta(days=1)):
        assert client.post("/v1/book/entries", headers=h, json={
            "property_id": pid, "direction": "out", "amount_paise": 20000, "method": "cash",
            "category_id": groceries, "entry_date": str(d)}).status_code == 201
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as conn:
        for d in (early + timedelta(days=1), late + timedelta(days=1)):
            [row] = rows(client, h, pid, start=str(d), end=str(d))
            assert row["balance_after_paise"] == book.balances(conn, [pid], d)["cash"]["balance_paise"]
        assert book.balances(conn, [pid], early + timedelta(days=1))["cash"]["balance_paise"] == 80000
        assert book.balances(conn, [pid], late + timedelta(days=1))["cash"]["balance_paise"] == 480000
