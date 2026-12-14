from datetime import date

import psycopg
import pytest

from app.money import rupees
from app.routers.ledger import prorated_rent
from tests.conftest import resident


@pytest.fixture()
def stay(client, world, girls_pg):
    # rent for calendar months (fixed rent day 1); move-in-day rent days: tests/test_rent_day.py
    client.put("/v1/payment-settings/rent-day", headers=world["owner"]["h"], json={"mode": "fixed", "fixed_day": 1})
    return client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident(),
        "move_in_date": "2026-11-16", "deposit_paise": 900000}).json()


def test_billing_prorates_and_is_idempotent(client, world, stay):
    h = world["owner"]["h"]
    first = client.post("/v1/billing/run", headers=h, json={"period": "2026-11"}).json()
    again = client.post("/v1/billing/run", headers=h, json={"period": "2026-11"}).json()
    assert (first["charges_created"], again["charges_created"]) == (1, 0)
    dec = client.post("/v1/billing/run", headers=h, json={"period": "2026-12"}).json()
    assert dec["charges_created"] == 1

    st = client.get(f"/v1/stays/{stay['id']}/statement", headers=h).json()
    charges = [e["amount_paise"] for e in st["entries"] if e["entry_type"] == "rent_due"]
    assert charges == [450000, 900000]  # 15 of 30 days in Nov, then full Dec
    assert st["balances"]["rent_outstanding_paise"] == 1350000


def test_payment_idempotent_by_upi_ref(client, world, stay):
    h = world["owner"]["h"]
    body = {"stay_id": stay["id"], "amount_paise": 450000, "external_ref": "UPI-4455"}
    a = client.post("/v1/ledger/payments", headers=h, json=body).json()
    b = client.post("/v1/ledger/payments", headers=h, json=body).json()
    assert (a["duplicate"], b["duplicate"], a["id"]) == (False, True, b["id"])
    clash = client.post("/v1/ledger/payments", headers=h, json=body | {"amount_paise": 1})
    assert clash.status_code == 409


def test_ledger_is_append_only_and_reversals_work(db, client, world, stay):
    h = world["owner"]["h"]
    pay = client.post("/v1/ledger/payments", headers=h,
                      json={"stay_id": stay["id"], "amount_paise": 100000, "method": "cash"}).json()
    with pytest.raises(psycopg.errors.RestrictViolation):
        db.execute("UPDATE ledger_entries SET amount_paise = 1 WHERE id = %s", (pay["id"],))
    with pytest.raises(psycopg.errors.RestrictViolation):
        db.execute("DELETE FROM ledger_entries WHERE id = %s", (pay["id"],))

    assert client.post(f"/v1/ledger/{pay['id']}/reverse", headers=world["warden"]["h"],
                       json={"reason": "Entered twice"}).status_code == 403
    rev = client.post(f"/v1/ledger/{pay['id']}/reverse", headers=h, json={"reason": "Entered twice"})
    assert rev.status_code == 201
    again = client.post(f"/v1/ledger/{pay['id']}/reverse", headers=h, json={"reason": "Entered twice"})
    assert again.status_code == 409
    st = client.get(f"/v1/stays/{stay['id']}/statement", headers=h).json()
    assert st["balances"]["rent_outstanding_paise"] == 0


def test_pending_rent_lists_only_outstanding(client, world, stay):
    h = world["owner"]["h"]
    client.post("/v1/billing/run", headers=h, json={"period": "2026-12"})
    pending = client.get("/v1/pending-rent", headers=h).json()["items"]
    assert [(d["room"], d["rent_outstanding_paise"]) for d in pending] == [("101", 900000)]


def test_prorate_and_rupee_formatting():
    assert prorated_rent(900000, date(2026, 11, 1), date(2026, 11, 1)) == 900000
    assert prorated_rent(1000000, date(2026, 2, 15), date(2026, 2, 1)) == 500000  # 14/28 days
    assert rupees(123456700) == "₹12,34,567"
    assert rupees(750050) == "₹7,500.50"
