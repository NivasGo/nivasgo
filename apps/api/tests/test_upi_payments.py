"""Pay by UPI (ADR 0034, UPI direct PR 3, migration 068): orders sent to a snapshot of the owner's UPI ID, I've paid,
Received / Not received (owner + warden only, audited) through the one confirm function, the new-owner guard for
booking amounts, and UPI name retention."""
from datetime import UTC, datetime, timedelta
from zoneinfo import ZoneInfo

import psycopg
import pytest
from psycopg.rows import dict_row

from app import retention
from app.payments import reconcile
from tests.conftest import TEST_DSN, make_user
from tests.test_bookings import booking_body, pg, run_expiry  # noqa: F401  (pg is a fixture)
from tests.test_upi_ids import (  # noqa: F401  (accepted is a fixture)
    CHECKS,
    NEW,
    OLD,
    URL,
    accepted,
    active_upi,
    outbox,
    resident_with_rent,
    waiting_id,
)

KAVYA = "+919000400011"


def allow_booking_upi(client, world, allowed=True):
    r = client.put(f"/v1/admin/operators/{world['operator_id']}/booking-upi", headers=world["admin"]["h"],
                   json={"allowed": allowed, "reason": "Known owner, visited by the team"})
    assert r.status_code == 200, r.text
    return r.json()


def booking_upi_on(client, world):
    client.put(f"{URL}/types", headers=world["owner"]["h"],
               json={"purpose": "booking_amount", "upi_enabled": True, "online_enabled": False})


def booking_type(client, world):
    return next(t for t in client.get(URL, headers=world["owner"]["h"]).json()["types"]
                if t["purpose"] == "booking_amount")


def test_new_owner_guard_booking_amount_by_gateway_until_a_track_record(client, db, world, pg, accepted):  # noqa: F811
    active_upi(client, world)
    booking_upi_on(client, world)
    # New owner: booking amounts go through the gateway only, even with Online payment switched off.
    t = booking_type(client, world)
    assert t["upi"] == {"offered": False, "reason": "upi_new_owner"} and t["online"]["offered"] is True
    body = client.get(URL, headers=world["owner"]["h"]).json()["booking_upi"]
    assert body == {"allowed": False, "move_ins": 0, "days_since_verified": 0, "allowed_by_admin": False}
    r = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=pg["tenant"]["h"])
    assert (r.status_code, r.json()["code"], r.json()["detail"]) == (409, "upi_not_offered", "upi_new_owner")
    assert client.post(f"/v1/bookings/{accepted['id']}/pay", headers=pg["tenant"]["h"]).status_code == 200
    # Rent by UPI is not affected.
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    assert client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).status_code == 200

    # An admin may allow it early (audited, with the reason) and take it back; owners and wardens can't.
    for who in ("owner", "warden"):
        assert client.put(f"/v1/admin/operators/{world['operator_id']}/booking-upi", headers=world[who]["h"],
                          json={"allowed": True, "reason": "please allow"}).status_code == 403
    url = f"/v1/admin/operators/{world['operator_id']}/booking-upi"
    assert client.get(url, headers=world["owner"]["h"]).status_code == 403
    assert client.get(url, headers=world["admin"]["h"]).json()["allowed"] is False
    assert allow_booking_upi(client, world)["allowed"] is True
    seen = client.get(url, headers=world["admin"]["h"]).json()
    assert seen["allowed"] is True and seen["allowed_by_admin"] is True
    assert booking_type(client, world)["upi"]["offered"] is True
    assert allow_booking_upi(client, world, False)["allowed"] is False
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'operator.booking_upi'").fetchone()[0] == 2

    # 60 days since NivasGo first accepted one of the operator's UPI IDs.
    db.execute("""INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, status, checked_by, checked_at,
                      created_by, created_at, replaced_at)
                  VALUES (%s, 'first.id@ybl', 'RAMESH', 'replaced', %s, now() - interval '61 days', %s,
                          now() - interval '62 days', now() - interval '10 days')""",
               (world["operator_id"], world["admin"]["id"], world["owner"]["id"]))
    assert booking_type(client, world)["upi"]["offered"] is True


def test_booking_window_x_new_owner_guard_x_upi_owner(client, db, world, pg):  # noqa: F811
    """ADR 0034 D7: online opens 30 days before the move-in. Where online is the only way to pay a booking amount
    (the new-owner guard, or an online-only owner), a request further out could never be paid: it is refused with
    the window; an owner allowed booking amounts by UPI still takes it (UPI now, online once inside the window)."""
    t, owner = pg["tenant"], world["owner"]
    today = datetime.now(ZoneInfo("Asia/Kolkata")).date()

    def request(days):
        return client.post("/v1/bookings", headers=t["h"],
                           json=booking_body(pg, move_in_date=str(today + timedelta(days=days))))

    def cancel(b):
        r = client.post(f"/v1/bookings/{b['id']}/cancel", headers=t["h"], json={"reason": "Plans changed, sorry"})
        assert r.status_code == 200, r.text

    def too_early(r):
        assert (r.status_code, r.json()["code"], r.json()["counts"]) == (
            422, "booking_request_too_early", {"window_days": 30}), r.text

    # Online only (the default) and no UPI ID: 31 days out is refused, 30 days is fine (and paid online).
    too_early(request(31))
    b = request(30).json()
    assert "id" in b, b
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=owner["h"]).json()[0]["bed_id"]
    assert client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=owner["h"],
                       json={"bed_id": bed}).status_code == 200
    assert client.post(f"/v1/bookings/{b['id']}/pay", headers=t["h"]).status_code == 200
    cancel(b)
    # Online paused by NivasGo: there was no way to pay anyway, so the window isn't the reason (not refused for it).
    db.execute("UPDATE feature_flags SET enabled = false WHERE key = 'payments.online'")
    try:
        r = request(31)
        assert r.status_code == 201, r.text
        cancel(r.json())
    finally:
        db.execute("UPDATE feature_flags SET enabled = true WHERE key = 'payments.online'")

    # New owner with an active UPI ID and booking amounts by UPI switched on: the guard sends them to the gateway.
    active_upi(client, world)
    booking_upi_on(client, world)
    assert booking_type(client, world)["upi"]["reason"] == "upi_new_owner"
    too_early(request(31))
    too_early(request(90))
    r = request(30)
    assert r.status_code == 201, r.text
    cancel(r.json())
    assert db.execute("SELECT count(*) FROM bookings WHERE property_id = %s", (pg["id"],)).fetchone()[0] == 3

    # Allowed booking amounts by UPI: 31 days out is taken; UPI is offered, online waits for the window.
    allow_booking_upi(client, world)
    client.put(f"{URL}/types", headers=owner["h"],
               json={"purpose": "booking_amount", "upi_enabled": True, "online_enabled": True})
    b = request(31).json()
    assert "id" in b, b
    bed = client.get(f"/v1/owner/bookings/{b['id']}/beds", headers=owner["h"]).json()[0]["bed_id"]
    assert client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=owner["h"],
                       json={"bed_id": bed}).status_code == 200
    o = client.get("/v1/me/pay-options", headers=t["h"],
                   params={"purpose": "booking_amount", "booking_id": b["id"]}).json()
    assert o["upi"]["offered"] is True
    assert o["online"] == {"offered": False, "reason": "online_move_in_far"}
    r = client.post(f"/v1/bookings/{b['id']}/pay", headers=t["h"])
    assert (r.status_code, r.json()["code"]) == (409, "online_move_in_far")
    assert client.post(f"/v1/bookings/{b['id']}/pay-by-upi", headers=t["h"]).status_code == 200


def _gateway_booking_moved_in(client, db, world, pg, phone, bed_id):  # noqa: F811
    from tests.conftest import resident
    tenant = make_user(db, phone, "Guest Tenant", [("tenant", None)])
    sharing = 2 if bed_id in {b["id"] for b in pg["r101"]["beds"]} else 3
    b = client.post("/v1/bookings", headers=tenant["h"], json=booking_body(pg, sharing=sharing)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/accept", headers=world["owner"]["h"], json={"bed_id": bed_id})
    ref = client.post(f"/v1/bookings/{b['id']}/pay", headers=tenant["h"]).json()["reference"]
    assert client.post(f"/v1/payments/simulated/{ref}/complete", json={"outcome": "success"}).status_code == 200
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"],
                    json={"bed_id": bed_id, "resident": resident(phone=phone), "booking_id": b["id"]})
    assert r.status_code == 201, r.text


def test_three_gateway_paid_move_ins_are_a_track_record_hand_added_ones_are_not(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    booking_upi_on(client, world)
    beds = [b["id"] for b in pg["r101"]["beds"] + pg["r102"]["beds"]]
    # Residents the owner adds by hand don't count; bookings paid through the gateway and moved in do.
    resident_with_rent(client, db, world, pg | {"r102": {"beds": [{"id": beds[0]}]}}, "+919000400021")
    assert booking_type(client, world)["upi"]["reason"] == "upi_new_owner"
    for i, bed in enumerate(beds[1:4]):
        _gateway_booking_moved_in(client, db, world, pg, f"+91900030005{i}", bed)
        expected = "upi_new_owner" if i < 2 else None
        assert booking_type(client, world)["upi"]["reason"] == expected
    assert client.get(URL, headers=world["owner"]["h"]).json()["booking_upi"]["move_ins"] == 3


def test_booking_amount_by_upi_i_have_paid_then_received(client, db, world, pg, accepted):  # noqa: F811
    active_upi(client, world)
    booking_upi_on(client, world)
    allow_booking_upi(client, world)
    t = pg["tenant"]
    r = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=t["h"])
    assert r.status_code == 200, r.text
    o = r.json()
    assert (o["upi_id"], o["upi_name"], o["status"], o["amount_paise"]) == (OLD, "RAMESH KUMAR", "created", 200000)
    assert o["upi_link"] == f"upi://pay?pa={OLD}&pn=RAMESH%20KUMAR&am=2000.00&cu=INR&tn={o['ref']}"
    assert client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=t["h"]).json()["id"] == o["id"]

    # Only the payer says paid; the reference must be 12 digits.
    stranger = make_user(db, "+919000300099", "Anil Stranger", [("tenant", None)])
    assert client.post("/v1/upi-payments/i-have-paid", headers=stranger["h"],
                       json={"payment_id": o["id"]}).status_code == 404
    assert client.post("/v1/upi-payments/i-have-paid", headers=t["h"],
                       json={"payment_id": o["id"], "upi_ref": "12345"}).status_code == 422
    r = client.post("/v1/upi-payments/i-have-paid", headers=t["h"],
                    json={"payment_id": o["id"], "upi_ref": "412345678901"})
    assert r.json()["status"] == "pending" and r.json()["tenant_says_paid_at"]
    claimed = outbox(db, "upi.payment_claimed")
    assert {str(x[2]) for x in claimed} >= {str(world["owner"]["id"]), str(world["warden"]["id"])}
    assert all(OLD not in x[1] for x in claimed) and o["ref"] in claimed[0][1]

    # Owners and wardens see it to confirm; staff can't; another operator's owner gets 404.
    items = client.get("/v1/upi-payments/to-confirm", headers=world["warden"]["h"]).json()["items"]
    assert [(i["ref"], i["status"], i["tenant_upi_ref"], i["payer_first_name"]) for i in items] == \
        [(o["ref"], "pending", "412345678901", "Priya")]
    assert client.get("/v1/upi-payments/to-confirm", headers=world["staff"]["h"]).status_code == 403
    for path in ("received", "not-received"):
        assert client.post(f"/v1/upi-payments/{path}", headers=world["staff"]["h"],
                           json={"payment_id": o["id"], "reason": "not in my bank"}).status_code == 403
    assert client.post("/v1/upi-payments/received", headers=world["other_owner"]["h"],
                       json={"payment_id": o["id"]}).status_code == 404

    r = client.post("/v1/upi-payments/received", headers=world["warden"]["h"], json={"payment_id": o["id"]})
    assert r.status_code == 200 and r.json() == {"id": o["id"], "ref": o["ref"], "status": "paid", "late": False}
    b = db.execute("SELECT status, paid_reference FROM bookings WHERE id = %s", (accepted["id"],)).fetchone()
    assert b == ("confirmed", o["ref"])
    who = db.execute("SELECT confirmed_by, method FROM payment_orders WHERE id = %s", (o["id"],)).fetchone()
    assert (str(who[0]), who[1]) == (str(world["warden"]["id"]), "upi")
    audited = db.execute("SELECT detail->>'ref' FROM audit_log WHERE action = 'upi_payment.received'").fetchone()
    assert audited[0] == o["ref"]
    assert outbox(db, "booking.confirmed")
    assert client.post("/v1/upi-payments/received", headers=world["owner"]["h"],
                       json={"payment_id": o["id"]}).json()["code"] == "payment_wrong_state"
    assert client.get("/v1/upi-payments/to-confirm", headers=world["owner"]["h"]).json()["items"] == []
    # No gateway refund for money paid straight to the owner.
    reference = db.execute("SELECT reference FROM payment_orders WHERE id = %s", (o["id"],)).fetchone()[0]
    r = client.post(f"/v1/admin/payments/{reference}/refund", headers=world["admin"]["h"],
                    json={"reason": "Tenant asked for it back"})
    assert r.json()["code"] == "upi_refund_by_owner"


def test_rent_by_upi_not_received_then_found_one_ledger_row_and_receipt(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    stay = resident_with_rent(client, db, world, pg, KAVYA)
    r = client.post("/v1/me/rent/pay-by-upi", headers=world["owner"]["h"], json={})
    assert r.json()["code"] == "stay_not_found"
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    assert (o["purpose"], o["amount_paise"], o["upi_id"]) == ("rent", 900000, OLD)
    client.post("/v1/upi-payments/i-have-paid", headers=kavya["h"], json={"payment_id": o["id"]})

    r = client.post("/v1/upi-payments/not-received", headers=world["owner"]["h"],
                    json={"payment_id": o["id"], "reason": "    no"})
    assert r.status_code == 422
    reason = "Nothing in my PhonePe for this amount"
    r = client.post("/v1/upi-payments/not-received", headers=world["owner"]["h"],
                    json={"payment_id": o["id"], "reason": reason})
    assert r.json()["status"] == "failed"
    [(_, variables, uid)] = outbox(db, "upi.not_received")[:1]
    assert reason in variables and OLD not in variables and str(uid) == str(kavya["id"])
    mine = client.get("/v1/me/upi-payments", headers=kavya["h"]).json()["items"]
    assert [(m["status"], m["not_received_reason"]) for m in mine] == [("failed", reason)]

    # The owner finds it later: Received still counts, once.
    r = client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": o["id"]})
    assert r.json()["status"] == "paid"
    rows = db.execute("""SELECT entry_type, amount_paise, method, external_ref FROM ledger_entries
                         WHERE payment_order_id = %s""", (o["id"],)).fetchall()
    assert rows == [("payment", 900000, "upi", o["ref"])]
    assert db.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s", (stay,)).fetchone()[0] == 0
    assert outbox(db, "payment.receipt")
    assert client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()["code"] == "nothing_to_pay"


def test_a_ready_not_received_reason_is_a_code_each_reader_sees_in_their_language(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    db.execute("UPDATE users SET language = 'te' WHERE id = %s", (kavya["id"],))
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    client.post("/v1/upi-payments/i-have-paid", headers=kavya["h"], json={"payment_id": o["id"]})

    url, h = "/v1/upi-payments/not-received", world["owner"]["h"]
    # Exactly one of a ready reason and the owner's own words; only the ready codes.
    for body in ({}, {"reason_code": "amount_less", "reason": "Amount is less"}, {"reason_code": "made_up"}):
        assert client.post(url, headers=h, json={"payment_id": o["id"], **body}).status_code == 422
    r = client.post(url, headers=h, json={"payment_id": o["id"], "reason_code": "amount_less"})
    assert r.json()["status"] == "failed", r.text
    row = db.execute("""SELECT not_received_reason, not_received_reason_code FROM payment_orders
                        WHERE id = %s""", (o["id"],)).fetchone()
    assert row == (None, "amount_less")

    # The tenant (Telugu) is told in Telugu, with this payment's amount; their app gets the code to show in theirs.
    msgs = db.execute("""SELECT language, variables->>'reason', recipient_user_id FROM notifications_outbox
                         WHERE event_key = 'upi.not_received' AND channel <> 'push_expo'""").fetchall()
    assert msgs and {m[0] for m in msgs} == {"te"} and {str(m[2]) for m in msgs} == {str(kavya["id"])}
    assert {m[1] for m in msgs} == {"మొత్తం ₹9,000 కంటే తక్కువ ఉంది"}
    mine = client.get("/v1/me/upi-payments", headers=kavya["h"]).json()["items"]
    assert [(m["not_received_reason"], m["not_received_reason_code"]) for m in mine] == [(None, "amount_less")]
    audited = db.execute("""SELECT detail->>'reason_code' FROM audit_log
                            WHERE action = 'upi_payment.not_received'""").fetchone()
    assert audited[0] == "amount_less"

    # Found later: Received clears the reason and its code.
    assert client.post("/v1/upi-payments/received", headers=h, json={"payment_id": o["id"]}).json()["status"] == "paid"
    row = db.execute("""SELECT not_received_reason, not_received_reason_code FROM payment_orders
                        WHERE id = %s""", (o["id"],)).fetchone()
    assert row == (None, None)


def test_the_database_keeps_one_not_received_reason(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    for reason, code in (("Typed reason", "amount_less"), (None, None), (None, "made_up")):
        with pytest.raises(psycopg.errors.CheckViolation):
            db.execute("""UPDATE payment_orders SET not_received_by = %s, not_received_reason = %s,
                          not_received_reason_code = %s WHERE id = %s""", (world["owner"]["id"], reason, code, o["id"]))


def test_an_order_keeps_the_upi_id_it_was_sent_to(client, db, world, pg, accepted):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    client.post("/v1/upi-payments/i-have-paid", headers=kavya["h"], json={"payment_id": o["id"]})
    client.post(f"{CHECKS}/{waiting_id(client, world, NEW)}/matches", headers=world["admin"]["h"])
    # The payment the tenant already made still shows (and is checked against) the UPI ID it went to.
    [mine] = client.get("/v1/me/upi-payments", headers=kavya["h"]).json()["items"]
    assert (mine["id"], mine["upi_id"]) == (o["id"], OLD)
    assert client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()["id"] == o["id"]
    # A new payment goes to the new UPI ID; an unpaid order made before the change is replaced by a fresh one.
    allow_booking_upi(client, world)
    booking_upi_on(client, world)
    first = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=pg["tenant"]["h"]).json()
    assert first["upi_id"] == NEW
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE operator_upi_ids SET upi_id = 'someone.else@ybl' WHERE upi_id = %s", (OLD,))


def test_a_booking_amount_after_the_hold_ended_is_late(client, db, world, pg, accepted):  # noqa: F811
    active_upi(client, world)
    booking_upi_on(client, world)
    allow_booking_upi(client, world)
    o = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=pg["tenant"]["h"]).json()
    client.post("/v1/upi-payments/i-have-paid", headers=pg["tenant"]["h"], json={"payment_id": o["id"]})
    run_expiry(datetime.now(UTC) + timedelta(days=3))
    assert db.execute("SELECT status FROM bookings WHERE id = %s", (accepted["id"],)).fetchone()[0] == "expired"
    # Reconciliation never expires a UPI order the tenant says is paid: the owner must answer it.
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        c.execute("UPDATE payment_orders SET expires_at = now() - interval '2 days' WHERE id = %s", (o["id"],))
        reconcile(c)
        c.commit()
    assert db.execute("SELECT status FROM payment_orders WHERE id = %s", (o["id"],)).fetchone()[0] == "pending"
    r = client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": o["id"]})
    assert r.json()["late"] is True
    assert db.execute("SELECT status FROM bookings WHERE id = %s", (accepted["id"],)).fetchone()[0] == "expired"


def test_upi_names_are_removed_only_after_the_retention_period_by_the_one_path(client, db, world):
    op, owner, admin = world["operator_id"], world["owner"]["id"], world["admin"]["id"]
    old, recent = (db.execute(
        """INSERT INTO operator_upi_ids (operator_id, upi_id, upi_name, status, checked_by, checked_at, created_by,
               created_at, replaced_at)
           VALUES (%s, %s, 'RAMESH KUMAR', 'replaced', %s, now() - %s::interval, %s, now() - %s::interval,
                   now() - %s::interval) RETURNING id""",
        (op, upi, admin, age, owner, age, age)).fetchone()[0]
        for upi, age in (("old.id@ybl", "9 years"), ("recent.id@ybl", "2 years")))
    with pytest.raises(psycopg.errors.CheckViolation):  # never by hand, not even for an expired row
        db.execute("UPDATE operator_upi_ids SET upi_name = 'Removed', name_removed_at = now() WHERE id = %s", (old,))
    for sql in ("UPDATE operator_upi_ids SET upi_id = upi_id_mask(upi_id) WHERE id = %s",
                "UPDATE operator_upi_ids SET upi_name = 'Removed', upi_id = upi_id_mask(upi_id), "
                "name_removed_at = now() WHERE id = %s"):
        with pytest.raises(psycopg.errors.CheckViolation):  # the mask too: only through the retention job
            db.execute(sql, (old,))
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        out = retention.run(c)
        c.commit()
    assert out["upi_names_removed"] == 1
    rows = {r[0]: (r[1], r[2]) for r in db.execute(
        "SELECT id::text, upi_name, upi_id FROM operator_upi_ids WHERE id IN (%s, %s)", (old, recent))}
    # "******" + the last 4 characters before the @ ("old.id" -> "d.id") + "@handle" (Srini, 2026-12-12).
    assert rows == {str(old): ("Removed", "******d.id@ybl"), str(recent): ("RAMESH KUMAR", "recent.id@ybl")}
    with pytest.raises(psycopg.errors.CheckViolation):  # and it stays masked
        db.execute("UPDATE operator_upi_ids SET upi_id = 'old.id@ybl' WHERE id = %s", (old,))
    detail = db.execute("SELECT detail::text FROM audit_log WHERE action = 'retention.upi_names_removed'").fetchone()[0]
    assert str(old) in detail and "RAMESH" not in detail


def test_review_fixes_lapsed_links_double_record_not_received_admin_lists_erasure(client, db, world, pg):  # noqa: F811
    active_upi(client, world)
    kavya = make_user(db, KAVYA, "Kavya Iyer", [("tenant", None)])
    resident_with_rent(client, db, world, pg, KAVYA)
    o = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    # Not received only after I've paid.
    r = client.post("/v1/upi-payments/not-received", headers=world["owner"]["h"],
                    json={"payment_id": o["id"], "reason": "Nothing in my bank yet"})
    assert r.json()["code"] == "payment_wrong_state"
    # An unpaid order lapses when its UPI ID is replaced: no old upi:// link stays usable.
    client.post(f"{CHECKS}/{waiting_id(client, world, NEW)}/matches", headers=world["admin"]["h"])
    assert db.execute("SELECT status FROM payment_orders WHERE id = %s", (o["id"],)).fetchone()[0] == "expired"
    r = client.post("/v1/upi-payments/i-have-paid", headers=kavya["h"], json={"payment_id": o["id"]})
    assert r.json()["code"] == "payment_wrong_state"
    fresh = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    assert fresh["upi_id"] == NEW and fresh["id"] != o["id"]

    # Not received, a new order, then the owner finds the first one: refused, so the rent isn't recorded twice.
    client.post("/v1/upi-payments/i-have-paid", headers=kavya["h"], json={"payment_id": fresh["id"]})
    client.post("/v1/upi-payments/not-received", headers=world["owner"]["h"],
                json={"payment_id": fresh["id"], "reason": "Nothing in my bank yet"})
    newer = client.post("/v1/me/rent/pay-by-upi", headers=kavya["h"], json={}).json()
    r = client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": fresh["id"]})
    assert r.json()["code"] == "upi_payment_superseded"
    assert client.post("/v1/upi-payments/received", headers=world["owner"]["h"],
                       json={"payment_id": newer["id"]}).json()["status"] == "paid"
    assert db.execute("SELECT count(*) FROM ledger_entries le JOIN payment_orders o ON o.id = le.payment_order_id "
                      "WHERE o.payment_method = 'upi_direct'").fetchone()[0] == 1

    # Admin finance views list gateway payments only (UPI went straight to the owner) and don't break on them.
    r = client.get("/v1/admin/payments", headers=world["admin"]["h"])
    assert r.status_code == 200 and all(i["ref"] != newer["ref"] for i in r.json()["items"])
    summary = client.get("/v1/admin/finance/summary", headers=world["admin"]["h"]).json()
    assert (summary["paid_30d_paise"], summary["orders_open"]) == (0, 0)  # the ₹9,000 UPI rent isn't gateway money

    # An order the owner never answers stops holding up the payer's erasure after 30 days.
    from app.privacy import erasure_blockers
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        db.execute("""INSERT INTO payment_orders (reference, operator_id, property_id, purpose, stay_id, payer_user_id,
                          amount_paise, payment_method, upi_id_id, expires_at, status, created_at)
                      SELECT 'ng_' || substr(md5(random()::text), 1, 24), operator_id, property_id, 'rent', stay_id,
                             payer_user_id, 50000, 'upi_direct', upi_id_id, now(), 'pending', now() - interval '31 days'
                      FROM payment_orders WHERE id = %s""", (newer["id"],))
        assert "payment_in_progress" not in erasure_blockers(c, kavya["id"])
