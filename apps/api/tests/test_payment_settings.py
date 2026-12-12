"""Owner Payment settings and which ways to pay a payment offers (ADR 0034, migration 066)."""
from datetime import UTC, datetime, timedelta

import psycopg
import pytest

from app.config import settings
from tests.test_bookings import booking_body, pg  # noqa: F401  (pg is a fixture)

URL = "/v1/payment-settings"


def add_upi(db, operator_id, created_by, *, status="active", property_id=None, upi="ramesh.k@okhdfc",
            checked_by=None):
    checked = status == "active"
    return db.execute(
        """INSERT INTO operator_upi_ids (operator_id, property_id, upi_id, upi_name, status, checked_by, checked_at,
               created_by)
           VALUES (%s, %s, %s, 'RAMESH KUMAR', %s, %s, %s, %s) RETURNING id""",
        (operator_id, property_id, upi, status, checked_by if checked else None,
         datetime.now(UTC) if checked else None, created_by)).fetchone()[0]


def types(body) -> dict:
    return {t["purpose"]: t for t in body["types"]}


def test_defaults_and_what_tenants_see(client, db, world):
    h, op = world["owner"]["h"], world["operator_id"]
    r = client.get(URL, headers=h)
    assert r.status_code == 200, r.text
    t = types(r.json())
    # Defaults: booking amount online, rent and deposit by UPI; nothing chosen yet.
    assert (t["booking_amount"]["upi_enabled"], t["booking_amount"]["online_enabled"]) == (False, True)
    assert (t["rent"]["upi_enabled"], t["rent"]["online_enabled"]) == (True, False)
    assert (t["deposit"]["upi_enabled"], t["deposit"]["online_enabled"]) == (True, False)
    assert not any(x["chosen"] for x in t.values())
    # No UPI ID yet: rent can't be paid by UPI, and says why.
    assert t["rent"]["upi"] == {"offered": False, "reason": "upi_not_set_up"}
    assert t["rent"]["online"] == {"offered": False, "reason": "off_by_owner"}
    assert t["booking_amount"]["online"]["offered"] is True  # the simulated gateway has an account

    add_upi(db, op, world["owner"]["id"], status="waiting_check")
    assert types(client.get(URL, headers=h).json())["rent"]["upi"]["reason"] == "upi_waiting_check"
    db.execute("""UPDATE operator_upi_ids SET status = 'active', checked_by = %s, checked_at = now()
                  WHERE operator_id = %s""", (world["admin"]["id"], op))
    body = client.get(URL, headers=h).json()
    assert types(body)["rent"]["upi"] == {"offered": True, "reason": None}
    assert [(u["upi_id"], u["status"], u["property_id"]) for u in body["upi_ids"]] == \
        [("ramesh.k@okhdfc", "active", None)]


def test_online_unavailable_falls_back_to_upi(client, db, world, monkeypatch):
    h, op = world["owner"]["h"], world["operator_id"]
    # Booking amounts by UPI need a track record (068); this operator is allowed early, as an admin can.
    db.execute("""UPDATE operators SET booking_upi_allowed_by = %s, booking_upi_allowed_at = now(),
                  booking_upi_allowed_reason = 'test: allowed early' WHERE id = %s""", (world["admin"]["id"], op))
    monkeypatch.setattr(settings, "payments_provider", "none")
    b = types(client.get(URL, headers=h).json())["booking_amount"]
    assert b["online"] == {"offered": False, "reason": "online_not_configured"}
    assert b["upi"]["offered"] is False and b["upi_fallback"] is False  # no UPI ID to fall back to

    add_upi(db, op, world["owner"]["id"], checked_by=world["admin"]["id"])
    b = types(client.get(URL, headers=h).json())["booking_amount"]
    assert b["upi"] == {"offered": True, "reason": None} and b["upi_fallback"] is True

    monkeypatch.setattr(settings, "payments_provider", "simulated")
    db.execute("UPDATE feature_flags SET enabled = false WHERE key = 'payments.online'")
    b = types(client.get(URL, headers=h).json())["booking_amount"]
    assert b["online"]["reason"] == "online_paused" and b["upi_fallback"] is True


def test_a_property_can_have_its_own_upi_id(db, world, girls_pg):
    from psycopg.rows import dict_row

    from app import pay_options as po
    from tests.conftest import TEST_DSN
    op, owner, admin = world["operator_id"], world["owner"]["id"], world["admin"]["id"]
    rows = psycopg.connect(TEST_DSN, autocommit=True, row_factory=dict_row)  # the app reads rows as dicts
    pid = girls_pg["property"]["id"]
    own = add_upi(db, op, owner, status="waiting_check", property_id=pid, upi="sai.ladies@okaxis")
    # Waiting for the check and no operator UPI ID: the reason says so.
    assert po.payee_upi_id(rows, op, pid) == (None, "upi_waiting_check")
    general = add_upi(db, op, owner, checked_by=admin)
    assert po.payee_upi_id(rows, op, pid)[0]["id"] == general  # the property's own isn't checked yet
    db.execute("UPDATE operator_upi_ids SET status = 'active', checked_by = %s, checked_at = now() WHERE id = %s",
               (admin, own))
    assert po.payee_upi_id(rows, op, pid)[0]["id"] == own
    assert po.payee_upi_id(rows, op, None)[0]["id"] == general  # other properties use the operator's
    rows.close()


def test_each_payment_type_keeps_one_way_to_pay(client, db, world):
    h, op = world["owner"]["h"], world["operator_id"]
    r = client.put(f"{URL}/types", headers=h, json={"purpose": "rent", "upi_enabled": False, "online_enabled": False})
    assert r.status_code == 422 and r.json()["code"] == "payment_method_required", r.text
    with pytest.raises(psycopg.errors.CheckViolation) as e:
        db.execute("""INSERT INTO operator_payment_settings (operator_id, purpose, upi_enabled, online_enabled,
                          updated_by) VALUES (%s, 'rent', false, false, %s)""", (op, world["owner"]["id"]))
    assert e.value.diag.constraint_name == "one_way_to_pay"

    r = client.put(f"{URL}/types", headers=h, json={"purpose": "deposit", "upi_enabled": True, "online_enabled": True})
    assert r.status_code == 200, r.text
    d = types(r.json())["deposit"]
    assert (d["upi_enabled"], d["online_enabled"], d["chosen"]) == (True, True, True)
    a = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'payment_settings.type'").fetchone()
    assert a[0] == world["owner"]["id"] and a[1]["purpose"] == "deposit" and a[1]["was_online"] is False


def test_only_the_owner_and_only_for_their_operator(client, db, world):
    for who in ("warden", "staff"):
        assert client.get(URL, headers=world[who]["h"]).status_code == 403, who
        r = client.put(f"{URL}/hold-hours", headers=world[who]["h"], json={"hours": 36})
        assert r.status_code == 403, who
    assert client.get(URL).status_code == 401
    # Another operator's owner changes only their own settings.
    r = client.put(f"{URL}/types", headers=world["other_owner"]["h"],
                   json={"purpose": "rent", "upi_enabled": False, "online_enabled": True})
    assert r.status_code == 200
    assert types(client.get(URL, headers=world["owner"]["h"]).json())["rent"]["chosen"] is False
    assert db.execute("SELECT count(*) FROM operator_payment_settings WHERE operator_id = %s",
                      (world["operator_id"],)).fetchone()[0] == 0


def test_owner_sets_how_long_an_accepted_booking_holds_the_bed(client, db, world, pg):  # noqa: F811
    h = world["owner"]["h"]
    assert client.get(URL, headers=h).json()["booking_hold_hours"] == settings.booking_hold_hours
    for bad in (11, 49):
        assert client.put(f"{URL}/hold-hours", headers=h, json={"hours": bad}).status_code == 422
    r = client.put(f"{URL}/hold-hours", headers=h, json={"hours": 36})
    assert r.status_code == 200 and r.json()["booking_hold_hours"] == 36 and r.json()["hold_hours_chosen"], r.text
    assert db.execute("SELECT detail FROM audit_log WHERE action = 'payment_settings.hold_hours'").fetchone()[0] == \
        {"hours": 36, "was": settings.booking_hold_hours}

    # The listing, the owner's request list and a new accept all use 36 hours.
    assert client.get(f"/v1/public/listings/{pg['slug']}/visit-slots").json()["hold_hours"] == 36
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    assert client.get("/v1/owner/requests", headers=h).json()["hold_hours"] == 36
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=h).json()[0]["bed_id"]
    before = datetime.now(UTC)
    r = client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=h, json={"bed_id": bed})
    assert r.status_code == 200, r.text
    held = db.execute("SELECT hold_expires_at FROM bookings WHERE id = %s", (b["id"],)).fetchone()[0]
    assert before + timedelta(hours=36) - timedelta(minutes=1) <= held <= datetime.now(UTC) + timedelta(hours=36)
    # Another operator keeps the platform default.
    assert client.get(URL, headers=world["other_owner"]["h"]).json()["booking_hold_hours"] == \
        settings.booking_hold_hours


def test_database_rules_for_upi_ids(db, world, girls_pg):
    op, owner, admin = world["operator_id"], world["owner"]["id"], world["admin"]["id"]
    add_upi(db, op, owner, checked_by=admin)
    add_upi(db, op, owner, status="waiting_check", upi="second@ybl")  # a change waits beside the active one (067)
    with pytest.raises(psycopg.errors.UniqueViolation):  # one active and one waiting per operator
        add_upi(db, op, owner, status="waiting_check", upi="third@ybl")
    other_op = db.execute("SELECT id FROM operators WHERE id <> %s LIMIT 1", (op,)).fetchone()[0]
    with pytest.raises(psycopg.errors.CheckViolation) as e:  # a property belongs to its own operator
        add_upi(db, other_op, owner, status="waiting_check", property_id=girls_pg["property"]["id"])
    assert e.value.diag.constraint_name == "upi_id_property_operator"
    with pytest.raises(psycopg.errors.CheckViolation):  # active only after NivasGo's check
        db.execute("""INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, status, created_by)
                      VALUES (%s, 'x.y@okicici', 'X Y', 'active', %s)""", (other_op, owner))
    with pytest.raises(psycopg.errors.CheckViolation):  # stored lower-case, name@handle
        add_upi(db, other_op, owner, status="waiting_check", upi="Ramesh@OKHDFC")
