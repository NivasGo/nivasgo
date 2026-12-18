from datetime import date, timedelta

from app.routers.stays import today_ist
from tests.conftest import resident


def move_in(client, h, bed_id, **res):
    return client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": bed_id, "resident": resident(**res), "deposit_paise": 1000000,
        "deposit_paid": True, "deposit_method": "upi", "deposit_ref": f"UPI-{bed_id[:8]}"})


def test_vacancy_is_derived_from_stays(client, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    assert client.get(f"/v1/properties/{pid}/vacancy", headers=h).json()["vacant_beds"] == 5

    bed = girls_pg["r101"]["beds"][0]["id"]
    assert move_in(client, h, bed).status_code == 201
    v = client.get(f"/v1/properties/{pid}/vacancy", headers=h).json()
    assert (v["vacant_beds"], v["occupied_beds"], v["is_fresh"]) == (4, 1, True)


def test_bed_cannot_be_double_booked(client, world, girls_pg):
    h = world["owner"]["h"]
    bed = girls_pg["r101"]["beds"][0]["id"]
    assert move_in(client, h, bed).status_code == 201
    second = move_in(client, h, bed, phone="+919000400002", full_name="Anitha")
    assert second.status_code == 409


def test_database_rejects_overlapping_history_even_if_api_is_bypassed(db, client, world, girls_pg):
    h = world["owner"]["h"]
    bed = girls_pg["r101"]["beds"][0]["id"]
    stay = move_in(client, h, bed).json()
    import psycopg
    import pytest
    with pytest.raises(psycopg.errors.ExclusionViolation):
        db.execute("INSERT INTO stays (bed_id, resident_id, move_in_date, rent_paise) VALUES (%s, %s, %s, 100)",
                   (bed, stay["resident_id"], date.today() - timedelta(days=400)))


def test_unmasked_aadhaar_is_rejected(client, world, girls_pg):
    bed = girls_pg["r101"]["beds"][0]["id"]
    r = move_in(client, world["owner"]["h"], bed, id_masked="1234 5678 9012")
    assert r.status_code == 422
    assert r.json()["constraint"] == "id_must_be_masked"


def test_consent_and_gender_policy_enforced(client, world, girls_pg):
    h, bed = world["owner"]["h"], girls_pg["r101"]["beds"][0]["id"]
    assert move_in(client, h, bed, consent_given=False).status_code == 422
    assert move_in(client, h, bed, gender="male").status_code == 422


def test_move_out_must_settle_deposit_exactly(client, world, girls_pg):
    h = world["owner"]["h"]
    stay = move_in(client, h, girls_pg["r101"]["beds"][0]["id"]).json()

    too_much = client.post(f"/v1/stays/{stay['id']}/move-out", headers=h, json={
        "deductions": [{"amount_paise": 50000, "reason": "Broken cupboard lock"}], "refund_paise": 1000000})
    assert too_much.status_code == 422

    ok = client.post(f"/v1/stays/{stay['id']}/move-out", headers=h, json={
        "deductions": [{"amount_paise": 50000, "reason": "Broken cupboard lock"}],
        "refund_paise": 950000, "refund_method": "upi", "refund_ref": "UPI-REFUND-1"})
    assert ok.status_code == 200
    b = ok.json()["balances"]
    assert (b["deposit_held_paise"], b["deposit_deducted_paise"]) == (0, 50000)
    assert ok.json()["stay"]["move_out_date"] is not None


def test_settlement_after_move_out_and_its_statement(client, db, world, girls_pg):
    h = world["owner"]["h"]
    stay = move_in(client, h, girls_pg["r101"]["beds"][0]["id"]).json()
    assert client.get(f"/v1/stays/{stay['id']}/resident", headers=h).json()["settlement"] is None
    assert client.get(f"/v1/stays/{stay['id']}/settlement.pdf", headers=h).json()["code"] == "stay_open"
    period = today_ist().strftime("%Y-%m")
    assert client.post("/v1/billing/run", headers=h, json={"period": period}).status_code == 200
    out = client.post(f"/v1/stays/{stay['id']}/move-out", headers=h, json={
        "deductions": [{"amount_paise": 50000, "reason": "Broken cupboard lock"}],
        "refund_paise": 950000, "refund_method": "upi", "refund_ref": "UPI-REFUND-1"})
    assert out.status_code == 200, out.text

    d = client.get(f"/v1/stays/{stay['id']}/resident", headers=world["warden"]["h"]).json()
    s = d["settlement"]
    charged = db.execute("SELECT sum(amount_paise) FROM ledger_entries WHERE stay_id = %s AND entry_type = 'rent_due'",
                         (stay["id"],)).fetchone()[0]
    assert s["deposit_held_paise"] == 1000000
    assert s["deductions"] == [{"amount_paise": 50000, "reason": "Broken cupboard lock"}]
    assert (s["deducted_paise"], s["refund_paise"], s["refund_method"], s["balanced"]) == (50000, 950000, "upi", True)
    assert s["deducted_paise"] + s["refund_paise"] == s["deposit_held_paise"]
    # Moved out on the day the period began: one day is owed, the rest of the charge came back (an adjustment).
    credited = db.execute(
        "SELECT sum(amount_paise) FROM ledger_entries WHERE stay_id = %s AND entry_type = 'adjustment'",
        (stay["id"],)).fetchone()[0]
    assert 0 < credited < charged
    # The credit is its own line, not part of "Rent paid".
    assert (s["rent_charged_paise"], s["rent_paid_paise"], s["rent_credited_paise"], s["pending_rent_paise"]) == \
        (charged, 0, credited, charged - credited)
    assert [c["amount_paise"] for c in s["rent_credits"]] == [credited]
    assert s["rent_credits"][0]["days_stayed"] == 1
    assert s["rent_paid_ahead_paise"] == 0
    assert s["move_out_date"] == d["resident"]["move_out_date"]

    for lang in ("en", "te"):
        pdf = client.get(f"/v1/stays/{stay['id']}/settlement.pdf", headers=h, params={"language": lang})
        assert pdf.status_code == 200 and pdf.headers["content-type"] == "application/pdf"
        assert pdf.content.startswith(b"%PDF") and pdf.headers["cache-control"] == "no-store"
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'document.settlement_download' "
                      "AND entity_id = %s", (stay["id"],)).fetchone()[0] == 2
    assert client.get(f"/v1/stays/{stay['id']}/settlement.pdf",
                      headers=world["other_owner"]["h"]).status_code == 404
    assert client.get(f"/v1/stays/{stay['id']}/settlement.pdf", headers=world["staff"]["h"]).status_code == 403


def test_tenant_isolation(client, world, girls_pg):
    pid = girls_pg["property"]["id"]
    assert client.get(f"/v1/properties/{pid}/beds", headers=world["other_owner"]["h"]).status_code == 404


def test_bed_map_never_exposes_personal_data(client, world, girls_pg):
    h, pid = world["owner"]["h"], girls_pg["property"]["id"]
    move_in(client, h, girls_pg["r101"]["beds"][0]["id"])
    beds = client.get(f"/v1/properties/{pid}/beds", headers=world["staff"]["h"]).json()
    occupied = [b for b in beds if b["status"] == "occupied"][0]
    assert occupied["resident_first_name"] == "Priya"
    assert "phone" not in occupied and "id_masked" not in occupied


def test_no_deposit_is_recorded_unless_the_owner_ticks_received(client, db, world, girls_pg):
    """"Deposit received now" is unticked by default (web and app); the API's default records no money either."""
    h = world["owner"]["h"]
    bed = girls_pg["r101"]["beds"][0]["id"]
    r = client.post("/v1/stays/move-in", headers=h,
                    json={"bed_id": bed, "resident": resident(), "deposit_paise": 1000000})
    assert r.status_code == 201, r.text
    stay = r.json()["id"]
    assert db.execute("SELECT count(*) FROM ledger_entries WHERE stay_id = %s AND entry_type = 'deposit_received'",
                      (stay,)).fetchone()[0] == 0
