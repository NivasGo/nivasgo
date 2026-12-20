"""Monthly meter readings: electricity in Pending rent (docs/adr/0038, migration 090)."""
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


def move_in(client, world, pg, bed=0, room="r101", on="2026-10-05", phone="+919000400001"):
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": pg[room]["beds"][bed]["id"], "resident": resident(phone=phone), "move_in_date": on,
        "deposit_paise": 900000})
    assert r.status_code == 201, r.text
    return r.json()["id"]


def record(client, h, stay_id, month, reading, **extra):
    return client.post(f"/v1/stays/{stay_id}/meter-readings", headers=h,
                       json={"month": month, "reading": reading} | extra)


def pending(db, stay_id) -> int:
    return db.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s", (stay_id,)).fetchone()[0]


def ledger(db, stay_id) -> list[tuple]:
    return [(str(t), a, r) for t, a, r in db.execute(
        "SELECT entry_type, amount_paise, reverses_entry_id FROM ledger_entries WHERE stay_id = %s ORDER BY id",
        (stay_id,)).fetchall() if str(t) != "deposit_received"]


def test_first_reading_is_the_start_then_units_times_rate_join_pending_rent(client, db, world, metered):
    h = world["owner"]["h"]
    stay = move_in(client, world, metered)
    first = record(client, h, stay, "2026-10", 4248)
    assert first.status_code == 201, first.text
    assert first.json() | {"id": 0, "created_at": None} == {
        "id": 0, "month": "2026-10-01", "reading": 4248, "previous_reading": None, "units": None, "unit_paise": None,
        "amount_paise": 0, "correction_reason": None, "created_at": None}
    assert ledger(db, stay) == [] and pending(db, stay) == 0  # the starting reading charges nothing

    second = record(client, world["warden"]["h"], stay, "2026-11", 4312).json()  # wardens record readings too
    assert (second["previous_reading"], second["units"], second["unit_paise"], second["amount_paise"]) == \
        (4248, 64, RATE, 64000)
    assert isinstance(second["amount_paise"], int)
    assert ledger(db, stay) == [("electricity_due", 64000, None)]
    assert db.execute("SELECT period FROM ledger_entries WHERE stay_id = %s AND entry_type = 'electricity_due'",
                      (stay,)).fetchone()[0].isoformat() == "2026-11-01"
    assert pending(db, stay) == 64000

    # Owner's Pending rent list and the stay's own view say how much of it is electricity
    rows = client.get("/v1/pending-rent", headers=h).json()
    assert [(r["rent_outstanding_paise"], r["electricity_paise"]) for r in rows["items"]] == [(64000, 64000)]
    view = client.get(f"/v1/stays/{stay}/meter-readings", headers=h).json()
    assert view["metered"] and view["unit_paise"] == RATE and view["readings"][0]["units"] == 64
    assert view["pending"] == {"pending_paise": 64000, "rent_paise": 0, "electricity": [{
        "month": "2026-11-01", "previous_reading": 4248, "reading": 4312, "units": 64, "unit_paise": RATE,
        "charged_paise": 64000, "unpaid_paise": 64000}]}

    # Every write is audit-logged
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'meter_reading.record' AND entity_id = %s",
                      (str(stay),)).fetchone()[0] == 2


def test_readings_never_go_down_one_per_month_and_months_in_order(client, db, world, metered):
    h = world["owner"]["h"]
    stay = move_in(client, world, metered)
    assert record(client, h, stay, "2026-10", 4248).status_code == 201
    r = record(client, h, stay, "2026-11", 4200)
    assert r.status_code == 422 and r.json()["code"] == "meter_reading_decreased"
    assert record(client, h, stay, "2026-11", 4248).json()["amount_paise"] == 0  # no units: nothing charged
    r = record(client, h, stay, "2026-11", 4300)
    assert r.status_code == 409 and r.json()["code"] == "meter_reading_exists"
    r = record(client, h, stay, "2026-10", 4300)  # an earlier month than the latest
    assert r.status_code == 409 and r.json()["code"] == "meter_reading_exists"
    r = record(client, h, stay, "2026-09", 4000)  # before the move-in month
    assert r.status_code == 422 and r.json()["code"] == "meter_reading_month_invalid"
    next_month = today_month(db, months=1)
    r = record(client, h, stay, next_month, 4400)  # a month that hasn't come
    assert r.status_code == 422 and r.json()["code"] == "meter_reading_month_invalid"
    assert ledger(db, stay) == []

    # The database holds the rules itself, whoever writes
    with pytest.raises(psycopg.errors.CheckViolation, match="cannot go down"):
        db.execute("INSERT INTO meter_readings (stay_id, month, reading) VALUES (%s, '2026-12-01', 10)", (stay,))
    with pytest.raises(psycopg.errors.RestrictViolation, match="append-only"):
        db.execute("UPDATE meter_readings SET reading = 1 WHERE stay_id = %s", (stay,))
    with pytest.raises(psycopg.errors.RestrictViolation, match="append-only"):
        db.execute("DELETE FROM meter_readings WHERE stay_id = %s", (stay,))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("INSERT INTO meter_readings (stay_id, month, reading) VALUES (%s, '2026-12-15', 5000)", (stay,))


def today_month(db, months: int) -> str:
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        d = today(c).replace(day=1)
    m = d.year * 12 + d.month - 1 + months
    return f"{m // 12}-{m % 12 + 1:02d}"


def test_a_correction_reverses_the_charge_and_charges_again(client, db, world, metered):
    h = world["owner"]["h"]
    stay = move_in(client, world, metered)
    record(client, h, stay, "2026-10", 4248)
    record(client, h, stay, "2026-11", 4312)
    r = record(client, h, stay, "2026-11", 4300, correction_reason="Typed 4312 by mistake")
    assert r.status_code == 201, r.text
    assert (r.json()["units"], r.json()["amount_paise"], r.json()["correction_reason"]) == \
        (52, 52000, "Typed 4312 by mistake")
    charge = db.execute("SELECT id FROM ledger_entries WHERE stay_id = %s AND entry_type = 'electricity_due' "
                        "ORDER BY id LIMIT 1", (stay,)).fetchone()[0]
    assert ledger(db, stay) == [("electricity_due", 64000, None), ("reversal", 64000, charge),
                                ("electricity_due", 52000, None)]
    assert pending(db, stay) == 52000
    view = client.get(f"/v1/stays/{stay}/meter-readings", headers=h).json()
    assert [x["reading"] for x in view["readings"]] == [4300, 4248]  # as they stand
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'meter_reading.correct'").fetchone()[0] == 1

    # A correction needs a reason; only the latest reading can be corrected; the next month counts from the fix
    r = record(client, h, stay, "2026-11", 4301, correction_reason="no")
    assert r.status_code == 422
    assert record(client, h, stay, "2026-12", 4400).json()["units"] == 100
    r = record(client, h, stay, "2026-11", 4301, correction_reason="Typed it wrong again")
    assert r.status_code == 409 and r.json()["code"] == "meter_reading_not_latest"
    r = record(client, h, stay, "2026-12", 4290, correction_reason="Lower than November now")
    assert r.status_code == 422 and r.json()["code"] == "meter_reading_decreased"
    assert pending(db, stay) == 52000 + 100000


def test_payments_settle_the_oldest_charges_first_and_the_parts_add_up(client, db, world, metered):
    h = world["owner"]["h"]
    stay = move_in(client, world, metered)
    db.execute("INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period) "
               "VALUES (%s, 'rent_due', 900000, '2026-11-01')", (stay,))
    record(client, h, stay, "2026-10", 1000)
    record(client, h, stay, "2026-11", 1064)  # ₹640, after November's rent
    db.execute("INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period) "
               "VALUES (%s, 'rent_due', 900000, '2026-12-01')", (stay,))

    def parts():
        return client.get(f"/v1/stays/{stay}/meter-readings", headers=h).json()["pending"]

    assert parts() | {"electricity": None} == {"pending_paise": 1864000, "rent_paise": 1800000, "electricity": None}
    paid = client.post("/v1/ledger/payments", headers=h, json={"stay_id": stay, "amount_paise": 920000,
                                                               "method": "cash"})
    assert paid.status_code == 201
    p = parts()  # November's rent paid, ₹200 of the electricity too
    assert (p["pending_paise"], p["rent_paise"], [x["unpaid_paise"] for x in p["electricity"]]) == \
        (944000, 900000, [44000])
    client.post("/v1/ledger/payments", headers=h, json={"stay_id": stay, "amount_paise": 44000, "method": "cash"})
    p = parts()
    assert (p["pending_paise"], p["rent_paise"], p["electricity"]) == (900000, 900000, [])


def test_pay_link_shows_rent_and_electricity(client, db, world, metered):
    h = world["owner"]["h"]
    stay = move_in(client, world, metered)
    db.execute("INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period) "
               "VALUES (%s, 'rent_due', 900000, '2026-12-01')", (stay,))
    record(client, h, stay, "2026-10", 1000)
    record(client, h, stay, "2026-11", 1064)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        _, url = payments.create_link(c, stay_id=stay, purpose="rent", amount_paise=964000, actor_id=None)
        _, other = payments.create_link(c, stay_id=stay, purpose="deposit", amount_paise=900000, actor_id=None)
    token = url.split("/pay/")[1].split("?")[0]
    link = client.get(f"/v1/pay/{token}").json()
    assert link["amount_paise"] == 964000
    assert link["pending"]["rent_paise"] == 900000
    assert [(x["units"], x["unit_paise"], x["unpaid_paise"]) for x in link["pending"]["electricity"]] == \
        [(64, RATE, 64000)]
    assert client.get(f"/v1/pay/{other.split('/pay/')[1].split('?')[0]}").json()["pending"] is None  # deposit

    # The WhatsApp reminder the owner sends carries the same breakdown
    rem = client.post(f"/v1/stays/{stay}/rent-reminder", headers=h).json()
    assert rem["amount_paise"] == 964000 and rem["pending"]["electricity"][0]["units"] == 64


def test_many_at_once_saves_each_row_on_its_own(client, db, world, metered):
    h = world["owner"]["h"]
    pid = metered["property"]["id"]
    a = move_in(client, world, metered, bed=0)
    b = move_in(client, world, metered, bed=1, phone="+919000400002")
    for s in (a, b):
        record(client, h, s, "2026-10", 500)
    listing = client.get(f"/v1/properties/{pid}/meter-readings?month=2026-11", headers=h).json()
    assert listing["metered"] and listing["unit_paise"] == RATE and listing["month"] == "2026-11-01"
    assert [(r["room"], r["bed"], r["first_name"], r["last"]["reading"], r["this_month"]) for r in listing["rows"]] \
        == [("101", "A", "Priya", 500, None), ("101", "B", "Priya", 500, None)]

    r = client.post(f"/v1/properties/{pid}/meter-readings", headers=h, json={"month": "2026-11", "readings": [
        {"stay_id": a, "reading": 550}, {"stay_id": b, "reading": 400}, {"stay_id": str(uuid4()), "reading": 1}]})
    assert r.status_code == 200, r.text
    out = r.json()
    assert [(x["stay_id"], x["units"], x["amount_paise"]) for x in out["saved"]] == [(a, 50, 50000)]
    assert [x["code"] for x in out["not_saved"]] == ["meter_reading_decreased", "stay_not_found"]
    assert pending(db, a) == 50000 and pending(db, b) == 0
    listing = client.get(f"/v1/properties/{pid}/meter-readings?month=2026-11", headers=h).json()
    assert [r["this_month"] and r["this_month"]["units"] for r in listing["rows"]] == [50, None]


def test_scoping_permissions_and_terms(client, db, world, metered):
    h = world["owner"]["h"]
    pid = metered["property"]["id"]
    stay = move_in(client, world, metered)
    other = world["other_owner"]["h"]
    for r in (client.get(f"/v1/stays/{stay}/meter-readings", headers=other),
              record(client, other, stay, "2026-10", 1),
              client.get(f"/v1/properties/{pid}/meter-readings", headers=other),
              client.post(f"/v1/properties/{pid}/meter-readings", headers=other,
                          json={"month": "2026-10", "readings": [{"stay_id": stay, "reading": 1}]})):
        assert r.status_code == 404, r.text
    staff = world["staff"]["h"]
    assert client.get(f"/v1/stays/{stay}/meter-readings", headers=staff).status_code == 403
    assert record(client, staff, stay, "2026-10", 1).status_code == 403
    assert client.get(f"/v1/properties/{pid}/meter-readings", headers=staff).status_code == 403
    assert db.execute("SELECT count(*) FROM meter_readings").fetchone()[0] == 0

    # Not metered: nothing to record, and the list says so
    db.execute("UPDATE properties SET electricity = 'included', electricity_unit_paise = NULL WHERE id = %s", (pid,))
    r = record(client, h, stay, "2026-10", 1)
    assert r.status_code == 409 and r.json()["code"] == "electricity_not_metered"
    listing = client.get(f"/v1/properties/{pid}/meter-readings", headers=h).json()
    assert listing["metered"] is False and listing["rows"] == []
    assert client.get(f"/v1/stays/{stay}/meter-readings", headers=h).json()["can_record"] is False


def test_move_out_settlement_counts_electricity_and_stops_readings(client, db, world, metered):
    h = world["owner"]["h"]
    stay = move_in(client, world, metered)
    record(client, h, stay, "2026-10", 1000)
    record(client, h, stay, "2026-11", 1064)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        from app.routers.stays import move_out_settlement
        s = move_out_settlement(c, stay, today(c))
    assert (s["electricity_charged_paise"], s["pending_rent_paise"]) == (64000, 64000)
    db.execute("UPDATE stays SET move_out_date = move_in_date + 40 WHERE id = %s", (stay,))
    r = record(client, h, stay, "2026-12", 1100)
    assert r.status_code == 409 and r.json()["code"] == "stay_closed"
