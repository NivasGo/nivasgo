"""Monthly meter readings: electricity in Pending rent (docs/adr/0038, migration 090).

A room's meter is split among its residents by days present; a resident may have their own meter instead."""
from datetime import date, timedelta
from uuid import uuid4

import psycopg
import pytest
from psycopg.rows import dict_row

from app import payments
from app.rent import today
from tests.conftest import TEST_DSN, resident

RATE = 1000  # ₹10 a unit


@pytest.fixture()
def metered(db, girls_pg):
    db.execute("UPDATE properties SET electricity = 'metered', electricity_unit_paise = %s WHERE id = %s",
               (RATE, girls_pg["property"]["id"]))
    return girls_pg


def move_in(client, world, pg, bed=0, room="r101", on="2026-10-01", phone="+919000400001", name="Priya Reddy"):
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": pg[room]["beds"][bed]["id"], "resident": resident(phone=phone, full_name=name),
        "move_in_date": on, "deposit_paise": 900000})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def room_reading(client, h, room_id, read_on, reading, **extra):
    return client.post(f"/v1/rooms/{room_id}/meter-readings", headers=h,
                       json={"read_on": read_on, "reading": reading} | extra)


def own_reading(client, h, stay_id, read_on, reading, **extra):
    return client.post(f"/v1/stays/{stay_id}/meter-readings", headers=h,
                       json={"read_on": read_on, "reading": reading} | extra)


def pending(db, stay_id) -> int:
    return db.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s", (stay_id,)).fetchone()[0]


def electricity(db, stay_id) -> list[int]:
    return [a for (a,) in db.execute(
        "SELECT amount_paise FROM ledger_entries WHERE stay_id = %s AND entry_type = 'electricity_due' ORDER BY id",
        (stay_id,)).fetchall()]


def test_a_room_meter_is_split_by_days_and_joins_pending_rent(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    a = move_in(client, world, metered, bed=0)
    b = move_in(client, world, metered, bed=1, phone="+919000400002", name="Sana Begum")
    first = room_reading(client, h, room, "2026-10-01", 4248)
    assert first.status_code == 201, first.text
    f = first.json()
    assert (f["kind"], f["month"], f["units"], f["amount_paise"], f["shares"]) == ("room", "2026-10-01", None, 0, [])
    assert pending(db, a) == pending(db, b) == 0  # the starting reading charges nothing

    second = room_reading(client, world["warden"]["h"], room, "2026-11-01", 4312)  # wardens read meters too
    s = second.json()
    assert (s["previous_reading"], s["previous_read_on"], s["units"], s["unit_paise"], s["amount_paise"]) == \
        (4248, "2026-10-01", 64, RATE, 64000)
    assert sorted((x["first_name"], x["days"], x["amount_paise"]) for x in s["shares"]) == \
        [("Priya", 31, 32000), ("Sana", 31, 32000)]
    assert electricity(db, a) == [32000] and electricity(db, b) == [32000]
    assert db.execute("SELECT DISTINCT period FROM ledger_entries WHERE entry_type = 'electricity_due'"
                      ).fetchone()[0].isoformat() == "2026-11-01"
    assert pending(db, a) == 32000 and isinstance(s["amount_paise"], int)

    rows = client.get("/v1/pending-rent", headers=h).json()["items"]
    assert sorted((r["rent_outstanding_paise"], r["electricity_paise"]) for r in rows) == [(32000, 32000)] * 2
    view = client.get(f"/v1/stays/{a}/meter-readings", headers=h).json()
    assert view["metered"] and not view["own_meter"] and view["meter"]["kind"] == "room"
    assert view["meter"]["room"] == "101" and view["meter"]["usual_units"] == 64
    assert view["pending"] == {"pending_paise": 32000, "rent_paise": 0, "electricity": [{
        "month": "2026-11-01", "shared": True, "previous_read_on": "2026-10-01", "read_on": "2026-11-01",
        "previous_reading": 4248, "reading": 4312, "units": 64, "unit_paise": RATE, "meter_paise": 64000,
        "days": 31, "all_days": 62, "charged_paise": 32000, "unpaid_paise": 32000}]}
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'meter_reading.record' AND entity = 'room' "
                      "AND entity_id = %s", (room,)).fetchone()[0] == 2


def test_mid_period_move_in_and_out_and_the_left_over_paise(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r102"]["id"]
    x = move_in(client, world, metered, bed=0, room="r102", on="2026-09-15", phone="+919000400011", name="Asha X")
    y = move_in(client, world, metered, bed=1, room="r102", on="2026-10-11", phone="+919000400012", name="Bindu Y")
    z = move_in(client, world, metered, bed=2, room="r102", on="2026-09-01", phone="+919000400013", name="Chitra Z")
    db.execute("UPDATE stays SET move_out_date = '2026-10-20' WHERE id = %s", (z,))
    room_reading(client, h, room, "2026-10-01", 100)
    s = room_reading(client, h, room, "2026-11-01", 110).json()  # 10 units = ₹100 over 31 days
    # Days: Asha 31, Bindu 21 (from 11 Oct), Chitra 20 (to 20 Oct, the move-out day counted): 72 in all.
    # Floor shares 4305 + 2916 + 2777 = 9998; the 2 paise left go to Asha (most days).
    got = {r["first_name"]: (r["days"], r["amount_paise"]) for r in s["shares"]}
    assert got == {"Asha": (31, 4307), "Bindu": (21, 2916), "Chitra": (20, 2777)}
    assert sum(a for _, a in got.values()) == s["amount_paise"] == 10000
    assert electricity(db, x) == [4307] and electricity(db, y) == [2916] and electricity(db, z) == [2777]


def test_a_tie_gives_the_left_over_paise_to_the_earliest_move_in(client, db, world, metered):
    db.execute("UPDATE properties SET electricity_unit_paise = 333 WHERE id = %s", (metered["property"]["id"],))
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    late = move_in(client, world, metered, bed=1, on="2026-09-25", phone="+919000400002", name="Late Comer")
    early = move_in(client, world, metered, bed=0, on="2026-09-20")
    room_reading(client, h, room, "2026-10-01", 7)
    assert room_reading(client, h, room, "2026-11-01", 8).json()["amount_paise"] == 333
    assert electricity(db, early) == [167] and electricity(db, late) == [166]


def test_an_own_meter_takes_the_resident_out_of_the_room_split(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    a = move_in(client, world, metered, bed=0)
    b = move_in(client, world, metered, bed=1, phone="+919000400002", name="Sana Begum")
    room_reading(client, h, room, "2026-10-01", 4248)
    start = own_reading(client, h, b, "2026-10-16", 500).json()  # Sana's own meter from 16 Oct
    assert (start["kind"], start["stay_id"], start["amount_paise"]) == ("own", b, 0)
    s = room_reading(client, h, room, "2026-11-01", 4294).json()  # 46 units: Priya 31 days, Sana 15 days
    assert sorted((x["first_name"], x["days"], x["amount_paise"]) for x in s["shares"]) == \
        [("Priya", 31, 31000), ("Sana", 15, 15000)]
    own = own_reading(client, h, b, "2026-11-16", 560).json()
    assert (own["units"], own["amount_paise"], [(x["days"], x["amount_paise"]) for x in own["shares"]]) == \
        (60, 60000, [(31, 60000)])
    assert pending(db, b) == 75000 and pending(db, a) == 31000
    view = client.get(f"/v1/stays/{b}/meter-readings", headers=h).json()
    assert view["own_meter"] and view["meter"]["kind"] == "own" and view["meter"]["readings"][0]["reading"] == 560
    s = room_reading(client, h, room, "2026-12-01", 4324).json()  # from now on the room's units are Priya's alone
    assert [(x["first_name"], x["amount_paise"]) for x in s["shares"]] == [("Priya", 30000)]
    listing = client.get(f"/v1/properties/{metered['property']['id']}/meter-readings?month=2026-12", headers=h).json()
    assert [(r["kind"], r["room"], r["bed"], r["residents"]) for r in listing["rows"]] == \
        [("room", "101", None, ["Priya"]), ("own", "101", "B", ["Sana"])]


def test_an_unusual_reading_is_saved_with_a_warning(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    move_in(client, world, metered, on="2026-06-01")
    room_reading(client, h, room, "2026-06-01", 1000)
    first = room_reading(client, h, room, "2026-07-01", 1030).json()
    assert (first["usual_units"], first["unusual"]) == (None, False)  # no history: no warning
    for d, r in (("2026-08-01", 1060), ("2026-09-01", 1090), ("2026-10-01", 1120)):
        assert room_reading(client, h, room, d, r).json()["unusual"] is False
    high = room_reading(client, h, room, "2026-11-01", 1220)  # 100 units, usual 30: saved, flagged
    assert high.status_code == 201 and (high.json()["usual_units"], high.json()["unusual"]) == (30, True)
    fixed = room_reading(client, h, room, "2026-11-01", 1210, correction_reason="Misread the 2 as a 3")
    assert (fixed.json()["units"], fixed.json()["unusual"]) == (90, False)  # 3x exactly is not above 3x


def test_readings_never_go_down_one_per_month_and_dates_in_order(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    stay = move_in(client, world, metered)
    assert room_reading(client, h, room, "2026-10-01", 4248).status_code == 201
    r = room_reading(client, h, room, "2026-11-01", 4200)
    assert r.status_code == 422 and r.json()["code"] == "meter_reading_decreased"
    assert room_reading(client, h, room, "2026-11-01", 4248).json()["amount_paise"] == 0  # no units, no charge
    r = room_reading(client, h, room, "2026-11-20", 4300)
    assert r.status_code == 409 and r.json()["code"] == "meter_reading_exists"
    r = room_reading(client, h, room, "2026-10-15", 4300)
    assert r.status_code == 409 and r.json()["code"] == "meter_reading_exists"
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        tomorrow = (today(c) + timedelta(days=1)).isoformat()
    r = room_reading(client, h, room, tomorrow, 4400)
    assert r.status_code == 422 and r.json()["code"] == "meter_reading_month_invalid"
    r = own_reading(client, h, stay, "2026-09-30", 1)  # an own meter before the move-in
    assert r.status_code == 422 and r.json()["code"] == "meter_reading_month_invalid"
    assert electricity(db, stay) == []

    # The database holds the rules itself, whoever writes
    with pytest.raises(psycopg.errors.CheckViolation, match="cannot go down"):
        db.execute("INSERT INTO meter_readings (room_id, read_on, reading) VALUES (%s, '2026-12-01', 10)", (room,))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("INSERT INTO meter_readings (room_id, stay_id, read_on, reading) VALUES (%s, %s, '2026-12-01', 1)",
                   (room, stay))
    for table in ("meter_readings", "meter_charges"):
        with pytest.raises(psycopg.errors.RestrictViolation, match="append-only"):
            db.execute(f"DELETE FROM {table}")


def test_a_correction_reverses_every_share_and_splits_again(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    a = move_in(client, world, metered, bed=0)
    b = move_in(client, world, metered, bed=1, phone="+919000400002", name="Sana Begum")
    room_reading(client, h, room, "2026-10-01", 4248)
    room_reading(client, h, room, "2026-11-01", 4312)
    r = room_reading(client, h, room, "2026-11-01", 4300, correction_reason="Typed 4312 by mistake")
    assert r.status_code == 201, r.text
    assert (r.json()["units"], r.json()["amount_paise"], r.json()["correction_reason"]) == \
        (52, 52000, "Typed 4312 by mistake")
    for s in (a, b):
        kinds = [(str(t), x) for t, x in db.execute(
            "SELECT entry_type, amount_paise FROM ledger_entries WHERE stay_id = %s AND entry_type <> "
            "'deposit_received' ORDER BY id", (s,)).fetchall()]
        assert kinds == [("electricity_due", 32000), ("reversal", 32000), ("electricity_due", 26000)]
        assert pending(db, s) == 26000
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'meter_reading.correct'").fetchone()[0] == 1
    assert room_reading(client, h, room, "2026-11-01", 4301, correction_reason="no").status_code == 422
    assert room_reading(client, h, room, "2026-12-01", 4400).json()["units"] == 100  # counts from the fix
    r = room_reading(client, h, room, "2026-11-01", 4301, correction_reason="Typed it wrong again")
    assert r.status_code == 409 and r.json()["code"] == "meter_reading_not_latest"


def test_payments_settle_the_oldest_charges_first_and_the_parts_add_up(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    stay = move_in(client, world, metered)
    db.execute("INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period) "
               "VALUES (%s, 'rent_due', 900000, '2026-11-01')", (stay,))
    room_reading(client, h, room, "2026-10-01", 1000)
    room_reading(client, h, room, "2026-11-01", 1064)  # ₹640, all hers (alone in the room)
    db.execute("INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period) "
               "VALUES (%s, 'rent_due', 900000, '2026-12-01')", (stay,))

    def parts():
        return client.get(f"/v1/stays/{stay}/meter-readings", headers=h).json()["pending"]

    assert (parts()["pending_paise"], parts()["rent_paise"]) == (1864000, 1800000)
    client.post("/v1/ledger/payments", headers=h, json={"stay_id": stay, "amount_paise": 920000, "method": "cash"})
    p = parts()  # November's rent paid, ₹200 of the electricity too
    assert (p["pending_paise"], p["rent_paise"], [x["unpaid_paise"] for x in p["electricity"]]) == \
        (944000, 900000, [44000])
    client.post("/v1/ledger/payments", headers=h, json={"stay_id": stay, "amount_paise": 44000, "method": "cash"})
    assert (parts()["rent_paise"], parts()["electricity"]) == (900000, [])


def test_pay_link_and_reminder_show_rent_and_electricity(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    stay = move_in(client, world, metered)
    move_in(client, world, metered, bed=1, phone="+919000400002", name="Sana Begum")
    db.execute("INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period) "
               "VALUES (%s, 'rent_due', 900000, '2026-12-01')", (stay,))
    room_reading(client, h, room, "2026-10-01", 1000)
    room_reading(client, h, room, "2026-11-01", 1064)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        _, url = payments.create_link(c, stay_id=stay, purpose="rent", amount_paise=932000, actor_id=None)
        _, other = payments.create_link(c, stay_id=stay, purpose="deposit", amount_paise=900000, actor_id=None)
    link = client.get(f"/v1/pay/{url.split('/pay/')[1].split('?')[0]}").json()
    assert link["amount_paise"] == 932000 and link["pending"]["rent_paise"] == 900000
    assert [(x["shared"], x["units"], x["days"], x["all_days"], x["unpaid_paise"])
            for x in link["pending"]["electricity"]] == [(True, 64, 31, 62, 32000)]
    assert client.get(f"/v1/pay/{other.split('/pay/')[1].split('?')[0]}").json()["pending"] is None  # deposit
    rem = client.post(f"/v1/stays/{stay}/rent-reminder", headers=h).json()
    assert rem["amount_paise"] == 932000 and rem["pending"]["electricity"][0]["charged_paise"] == 32000


def test_many_at_once_saves_each_meter_on_its_own(client, db, world, metered):
    h = world["owner"]["h"]
    pid = metered["property"]["id"]
    a = move_in(client, world, metered, bed=0)
    c = move_in(client, world, metered, bed=0, room="r102", phone="+919000400003", name="Divya Rao")
    for room in (metered["r101"]["id"], metered["r102"]["id"]):
        room_reading(client, h, room, "2026-10-01", 500)
    listing = client.get(f"/v1/properties/{pid}/meter-readings?month=2026-11", headers=h).json()
    assert listing["metered"] and listing["unit_paise"] == RATE and listing["month"] == "2026-11-01"
    assert [(r["kind"], r["room"], r["residents"], r["last"]["reading"], r["this_month"]) for r in listing["rows"]] \
        == [("room", "101", ["Priya"], 500, None), ("room", "102", ["Divya"], 500, None)]

    r = client.post(f"/v1/properties/{pid}/meter-readings", headers=h, json={"read_on": "2026-11-01", "readings": [
        {"room_id": metered["r101"]["id"], "reading": 550}, {"room_id": metered["r102"]["id"], "reading": 400},
        {"room_id": str(uuid4()), "reading": 1}, {"stay_id": str(uuid4()), "reading": 1}]})
    assert r.status_code == 200, r.text
    out = r.json()
    assert [(x["room_id"], x["units"], x["amount_paise"]) for x in out["saved"]] == [(metered["r101"]["id"], 50, 50000)]
    assert [x["code"] for x in out["not_saved"]] == ["meter_reading_decreased", "room_not_found", "stay_not_found"]
    assert pending(db, a) == 50000 and pending(db, c) == 0
    bad = client.post(f"/v1/properties/{pid}/meter-readings", headers=h, json={"readings": [
        {"room_id": metered["r101"]["id"], "stay_id": a, "reading": 1}]})
    assert bad.status_code == 422


def test_scoping_permissions_and_terms(client, db, world, metered):
    h = world["owner"]["h"]
    pid = metered["property"]["id"]
    room = metered["r101"]["id"]
    stay = move_in(client, world, metered)
    other = world["other_owner"]["h"]
    for r in (client.get(f"/v1/stays/{stay}/meter-readings", headers=other),
              own_reading(client, other, stay, "2026-10-01", 1),
              room_reading(client, other, room, "2026-10-01", 1),
              client.get(f"/v1/properties/{pid}/meter-readings", headers=other),
              client.post(f"/v1/properties/{pid}/meter-readings", headers=other,
                          json={"readings": [{"room_id": room, "reading": 1}]})):
        assert r.status_code == 404, r.text
    staff = world["staff"]["h"]
    assert client.get(f"/v1/stays/{stay}/meter-readings", headers=staff).status_code == 403
    assert room_reading(client, staff, room, "2026-10-01", 1).status_code == 403
    assert client.get(f"/v1/properties/{pid}/meter-readings", headers=staff).status_code == 403
    assert db.execute("SELECT count(*) FROM meter_readings").fetchone()[0] == 0

    db.execute("UPDATE properties SET electricity = 'included', electricity_unit_paise = NULL WHERE id = %s", (pid,))
    r = room_reading(client, h, room, "2026-10-01", 1)
    assert r.status_code == 409 and r.json()["code"] == "electricity_not_metered"
    listing = client.get(f"/v1/properties/{pid}/meter-readings", headers=h).json()
    assert listing["metered"] is False and listing["rows"] == []
    assert client.get(f"/v1/stays/{stay}/meter-readings", headers=h).json()["meter"]["can_record"] is False


def test_move_out_settlement_counts_electricity_and_own_meters_stop(client, db, world, metered):
    h = world["owner"]["h"]
    room = metered["r101"]["id"]
    stay = move_in(client, world, metered)
    room_reading(client, h, room, "2026-10-01", 1000)
    room_reading(client, h, room, "2026-11-01", 1064)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        from app.routers.stays import move_out_settlement
        s = move_out_settlement(c, stay, date(2026, 11, 10))
    assert (s["electricity_charged_paise"], s["pending_rent_paise"]) == (64000, 64000)
    db.execute("UPDATE stays SET move_out_date = '2026-11-10' WHERE id = %s", (stay,))
    r = own_reading(client, h, stay, "2026-11-11", 1100)
    assert r.status_code == 409 and r.json()["code"] == "stay_closed"
