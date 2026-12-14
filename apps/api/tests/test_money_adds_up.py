"""Money adds up (SaaradhiGo lessons, item 4; docs/design/MONEY-WORDS.md). Every money number a person sees equals
what the ledger says, for a seeded property with a partial payment, a reversed payment, a deposit deduction with a
deposit refund at move-out, and a booking amount credited at move-in.

The ledger truth is computed here straight from `ledger_entries` (reversed entries left out), not from the views
the endpoints use, so a view and a screen can't agree on the same mistake.
"""
from collections import defaultdict
from datetime import datetime
from uuid import uuid4
from zoneinfo import ZoneInfo

import pytest

from tests.conftest import make_user, resident
from tests.test_bookings import booking_body
from tests.test_owner import pg  # noqa: F401  (fixture: a listed property with rooms 101 and 102)

EFFECTIVE = """SELECT e.stay_id, e.entry_type::text AS entry_type, e.amount_paise, e.created_at
               FROM ledger_entries e
               WHERE e.entry_type <> 'reversal'
                 AND NOT EXISTS (SELECT 1 FROM ledger_entries r WHERE r.reverses_entry_id = e.id)"""


def ledger(db) -> dict[str, dict[str, int]]:
    """stay id -> {entry type: sum of paise} for entries that still count."""
    out: dict[str, dict[str, int]] = defaultdict(lambda: defaultdict(int))
    for stay_id, kind, paise, _ in db.execute(EFFECTIVE):
        out[str(stay_id)][kind] += paise
    return out


def pending(t: dict[str, int]) -> int:
    return t["rent_due"] - t["payment"] - t["adjustment"]


def held(t: dict[str, int]) -> int:
    return t["deposit_received"] - t["deposit_deduction"] - t["deposit_refund"]


@pytest.fixture()
def scenario(client, db, world, pg):  # noqa: F811
    h = world["owner"]["h"]
    beds = pg["r101"]["beds"], pg["r102"]["beds"]
    move_in = {"deposit_paid": True, "move_in_date": "2026-10-01"}
    # Priya (room 101, ₹9,000): two months billed, a partial payment, and a payment entered twice then reversed.
    priya = client.post("/v1/stays/move-in", headers=h, json=move_in | {
        "bed_id": beds[0][0]["id"], "resident": resident(), "deposit_paise": 900000}).json()
    # Lakshmi (room 102, ₹7,500): paid October, then moves out with a ₹1,250 deduction and the rest refunded.
    lakshmi = client.post("/v1/stays/move-in", headers=h, json=move_in | {
        "bed_id": beds[1][0]["id"], "resident": resident(full_name="Lakshmi Devi", phone="+919000400002"),
        "deposit_paise": 750000}).json()
    for period in ("2026-10", "2026-11"):
        assert client.post("/v1/billing/run", headers=h, json={"period": period}).status_code == 200
    client.post("/v1/ledger/payments", headers=h, json={"stay_id": priya["id"], "amount_paise": 500000})
    twice = client.post("/v1/ledger/payments", headers=h,
                        json={"stay_id": priya["id"], "amount_paise": 500000, "method": "cash"}).json()
    assert client.post(f"/v1/ledger/{twice['id']}/reverse", headers=h,
                       json={"reason": "Entered twice"}).status_code == 201
    client.post("/v1/ledger/payments", headers=h, json={"stay_id": lakshmi["id"], "amount_paise": 1500000})
    out = client.post(f"/v1/stays/{lakshmi['id']}/move-out", headers=h, json={
        "deductions": [{"amount_paise": 125000, "reason": "Broken cupboard door"}],
        "refund_paise": 625000, "refund_method": "upi", "refund_ref": "UPI-REFUND-1"})
    assert out.status_code == 200, out.text
    # Ravi books online: the booking amount is paid, then counts as a rent payment at move-in.
    tenant = make_user(db, "+919000300001", "Ravi Kumar", [("tenant", None)])
    b = client.post("/v1/bookings", headers=tenant["h"], json=booking_body({"id": pg["id"]})).json()
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()[0]["bed_id"]
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": bed})
    client.post(f"/v1/owner/bookings/{b['id']}/mark-paid", headers=h, json={"reference": "UPI 77"})
    ravi = client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": bed, "resident": resident(full_name="Ravi Kumar", phone=tenant["phone"], gender="female"),
        "booking_id": b["id"]})
    assert ravi.status_code == 201, ravi.text
    return {"h": h, "priya": priya, "lakshmi": lakshmi, "ravi": ravi.json(), "booking": b, "tenant": tenant}


def test_statements_equal_the_ledger(client, db, scenario):
    truth = ledger(db)
    for who in ("priya", "lakshmi", "ravi"):
        stay_id = scenario[who]["id"]
        st = client.get(f"/v1/stays/{stay_id}/statement", headers=scenario["h"]).json()
        assert st["balances"]["rent_outstanding_paise"] == pending(truth[stay_id]), who
        assert st["balances"]["deposit_held_paise"] == held(truth[stay_id]), who
    lakshmi = truth[scenario["lakshmi"]["id"]]
    assert (lakshmi["deposit_deduction"], lakshmi["deposit_refund"], held(lakshmi)) == (125000, 625000, 0)
    assert pending(truth[scenario["priya"]["id"]]) == 900000 + 900000 - 500000  # the reversed payment doesn't count


def test_owner_dashboard_and_residents_equal_the_ledger(client, db, scenario, pg):  # noqa: F811
    truth, h = ledger(db), scenario["h"]
    current = [scenario["priya"]["id"], scenario["ravi"]["id"]]  # Lakshmi moved out
    dash = client.get(f"/v1/properties/{pg['id']}/dashboard", headers=h).json()
    assert dash["pending_rent_paise"] == sum(max(0, pending(truth[s])) for s in current)
    assert dash["residents_with_pending"] == sum(pending(truth[s]) > 0 for s in current)

    rows = client.get(f"/v1/properties/{pg['id']}/residents", headers=h).json()["items"]
    by_stay = {r["stay_id"]: r for r in rows}
    for s in current:
        assert by_stay[s]["pending_rent_paise"] == pending(truth[s])
        assert by_stay[s]["deposit_held_paise"] == held(truth[s])


def test_payments_page_equals_the_ledger(client, db, scenario, pg):  # noqa: F811
    page = client.get(f"/v1/properties/{pg['id']}/payments", headers=scenario["h"], params={"limit": 100}).json()
    shown = sorted((r["stay_id"], r["entry_type"], r["amount_paise"]) for r in page["items"]
                   if r["entry_type"] != "reversal" and not r["reversed"])
    kinds = ("payment", "deposit_received", "deposit_refund")
    truth = sorted((str(s), k, p) for s, k, p, _ in db.execute(EFFECTIVE) if k in kinds)
    assert shown == truth
    assert sum(r["reversed"] for r in page["items"]) == 1  # the payment entered twice is marked, not hidden


def test_reports_collected_equals_the_ledger(client, db, scenario, pg):  # noqa: F811
    months = client.get(f"/v1/properties/{pg['id']}/reports", headers=scenario["h"], params={"months": 3}).json()
    paid = sum(p for _, k, p, _ in db.execute(EFFECTIVE) if k == "payment")
    assert sum(m["rent_collected_paise"] for m in months["months"]) == paid  # all paid this month, in India time


def test_tenant_booking_panel_equals_the_booking_and_the_ledger(client, db, scenario):
    mine = client.get("/v1/me/bookings", headers=scenario["tenant"]["h"]).json()["items"]
    (booking,) = [b for b in mine if b["id"] == scenario["booking"]["id"]]
    row = db.execute("SELECT rent_paise, deposit_paise, booking_amount_paise FROM bookings WHERE id = %s",
                     (booking["id"],)).fetchone()
    assert (booking["rent_paise"], booking["deposit_paise"], booking["booking_amount_paise"]) == tuple(row)
    credited = ledger(db)[scenario["ravi"]["id"]]["payment"]
    assert credited == booking["booking_amount_paise"]  # "adjusted against your first month's rent"


def test_pending_rent_total_covers_every_page(client, db, scenario):
    """The app shows this total; summing one page in the client undercounts once residents span pages."""
    this_month = datetime.now(ZoneInfo("Asia/Kolkata")).strftime("%Y-%m")
    client.post("/v1/billing/run", headers=scenario["h"], json={"period": this_month})  # Ravi now owes rent too
    truth = ledger(db)
    first = client.get("/v1/pending-rent", headers=scenario["h"], params={"limit": 1}).json()
    assert len(first["items"]) == 1 and first["next_cursor"]
    current = [scenario["priya"]["id"], scenario["ravi"]["id"]]
    assert first["total_paise"] == sum(max(0, pending(truth[s])) for s in current)
    other = client.get("/v1/pending-rent", headers=scenario["h"], params={"property_id": str(uuid4())}).json()
    assert (other["items"], other["total_paise"]) == ([], 0)  # another property id: nothing (operator-scoped)


def test_move_out_settlement_equals_the_ledger(client, db, scenario):
    stay_id = scenario["lakshmi"]["id"]
    t = ledger(db)[stay_id]
    s = client.get(f"/v1/stays/{stay_id}/resident", headers=scenario["h"]).json()["settlement"]
    assert s["deposit_held_paise"] == t["deposit_received"] == 750000
    assert (s["deducted_paise"], s["refund_paise"]) == (t["deposit_deduction"], t["deposit_refund"]) == (125000, 625000)
    assert s["deducted_paise"] + s["refund_paise"] == s["deposit_held_paise"] and s["balanced"]
    # Move-out credits are their own lines; "Rent paid" is payments and waivers.
    assert s["rent_charged_paise"] == t["rent_due"]
    assert s["rent_paid_paise"] + s["rent_credited_paise"] == t["payment"] + t["adjustment"]
    assert s["pending_rent_paise"] == max(0, pending(t))
    assert s["rent_paid_ahead_paise"] == max(0, -pending(t))
    assert s["deductions"] == [{"amount_paise": 125000, "reason": "Broken cupboard door"}]
