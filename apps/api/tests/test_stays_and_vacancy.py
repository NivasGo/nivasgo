from datetime import date, timedelta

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
    second = move_in(client, h, bed, phone="+919876500002", full_name="Anitha")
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
