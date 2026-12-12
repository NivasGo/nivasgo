"""A tenant cancels a visit or booking (migration 071): the reason is one the tenant chose (a ready reason, stored as a
code and shown in each reader's language, or their own words; never a default), and before cancelling a paid booking
they are told what happens to the booking amount (TenantBooking.if_cancelled, the same rules as on_booking_closed)."""
import psycopg
import pytest

from app.config import settings
from tests.conftest import make_user
from tests.test_bookings import booking_body, pg, slots  # noqa: F401  (pg is a fixture)
from tests.test_payments import complete
from tests.test_upi_ids import accepted, active_upi  # noqa: F401  (accepted is a fixture)
from tests.test_upi_payments import allow_booking_upi, booking_upi_on

OWNER, WARDEN = "+919000200001", "+919000200002"


def mine(client, pg, ref):  # noqa: F811
    return next(b for b in client.get("/v1/me/bookings", headers=pg["tenant"]["h"]).json()["items"] if b["ref"] == ref)


def cancel(client, pg, booking, body):  # noqa: F811
    return client.post(f"/v1/bookings/{booking['id']}/cancel", headers=pg["tenant"]["h"], json=body)


def told(db):
    """booking.cancelled SMS sent: recipient phone -> the reason it carried."""
    rows = db.execute("""SELECT to_address, variables FROM notifications_outbox
                         WHERE event_key = 'booking.cancelled' AND channel = 'sms_dlt'""").fetchall()
    return {to: v["reason"] for to, v in rows}


def test_there_is_no_default_reason(client, db, world, pg, accepted):  # noqa: F811
    for body in ({}, {"reason_code": "found_other", "reason": "Found a place"}, {"reason_code": "cheaper"},
                 {"reason": "  ok "}, {"reason": "   "}):
        r = cancel(client, pg, accepted, body)
        assert r.status_code == 422, (body, r.text)
    assert mine(client, pg, accepted["ref"])["status"] == "accepted"
    # Own words still work (trimmed), stored as typed with no code.
    r = cancel(client, pg, accepted, {"reason": "  Moving to Pune instead  "})
    assert r.status_code == 200, r.text
    assert (r.json()["cancel_reason"], r.json()["cancel_reason_code"]) == ("Moving to Pune instead", None)


def test_a_ready_reason_is_a_code_each_reader_sees_in_their_language(client, db, world, pg, accepted):  # noqa: F811
    db.execute("UPDATE users SET language = 'te' WHERE phone = %s", (WARDEN,))
    r = cancel(client, pg, accepted, {"reason_code": "too_far"})
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["cancel_reason"], r.json()["cancel_reason_code"]) == \
        ("cancelled", None, "too_far")
    assert db.execute("SELECT cancel_reason, cancel_reason_code, cancelled_by FROM bookings WHERE id = %s",
                      (accepted["id"],)).fetchone() == (None, "too_far", "tenant")
    # The owner reads English, the warden Telugu: same code, each in their own language.
    reasons = told(db)
    assert reasons[OWNER] == "Too far from office or college"
    assert reasons[WARDEN] == "ఆఫీసు లేదా కళాశాలకు చాలా దూరం"
    # The owner console gets the code (it shows i18n cancel.<code> in the reader's language).
    items = client.get("/v1/owner/requests?state=all", headers=world["owner"]["h"]).json()["items"]
    assert next(i for i in items if i["ref"] == accepted["ref"])["cancel_reason_code"] == "too_far"
    # The person's own data export carries it too.
    export = client.get("/v1/me/data-export", headers=pg["tenant"]["h"])
    assert export.status_code == 200, export.text
    assert [b["cancel_reason_code"] for b in export.json()["bookings"]] == ["too_far"]


def test_a_visit_cancels_with_a_ready_reason_too(client, db, world, pg):  # noqa: F811
    v = client.post("/v1/visits", headers=pg["tenant"]["h"],
                    json={"property_id": pg["id"], "slot_at": slots(client, pg)[0]}).json()
    assert client.post(f"/v1/visits/{v['id']}/cancel", headers=pg["tenant"]["h"], json={}).status_code == 422
    r = client.post(f"/v1/visits/{v['id']}/cancel", headers=pg["tenant"]["h"], json={"reason_code": "plans_changed"})
    assert r.status_code == 200, r.text
    assert (r.json()["status"], r.json()["cancel_reason"], r.json()["cancel_reason_code"]) == \
        ("cancelled", None, "plans_changed")


def test_the_database_keeps_one_cancel_reason(db, world, pg, accepted):  # noqa: F811
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE bookings SET status = 'cancelled', cancel_reason = 'x y z', cancel_reason_code = 'too_far' "
                   "WHERE id = %s", (accepted["id"],))


def test_without_a_reason_the_database_refuses_a_cancel(db, world, pg, accepted):  # noqa: F811
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE bookings SET status = 'cancelled' WHERE id = %s", (accepted["id"],))


# --- what happens to the money ---------------------------------------------------------------------

def test_unpaid_bookings_have_no_money_to_explain(client, db, world, pg, accepted):  # noqa: F811
    assert mine(client, pg, accepted["ref"])["if_cancelled"] is None


def test_paid_online_is_refunded_automatically_unless_the_policy_keeps_it(client, db, world, pg, accepted,  # noqa: F811
                                                                         monkeypatch):
    co = client.post(f"/v1/bookings/{accepted['id']}/pay", headers=pg["tenant"]["h"]).json()
    complete(client, co["reference"])
    assert mine(client, pg, accepted["ref"])["status"] == "confirmed"
    assert mine(client, pg, accepted["ref"])["if_cancelled"] == "refund_online"
    monkeypatch.setattr(settings, "booking_refund_on_tenant_cancel", "none")
    assert mine(client, pg, accepted["ref"])["if_cancelled"] == "not_refunded"
    monkeypatch.setattr(settings, "booking_refund_on_tenant_cancel", "full")
    # What the screen said is what happens.
    r = cancel(client, pg, accepted, {"reason_code": "found_other"})
    assert r.status_code == 200, r.text
    assert r.json()["payment_status"] in ("refund_processing", "refunded") and r.json()["if_cancelled"] is None


def test_paid_by_upi_to_the_owner_the_owner_sends_it_back(client, db, world, pg, accepted):  # noqa: F811
    active_upi(client, world)
    booking_upi_on(client, world)
    allow_booking_upi(client, world)
    o = client.post(f"/v1/bookings/{accepted['id']}/pay-by-upi", headers=pg["tenant"]["h"]).json()
    assert mine(client, pg, accepted["ref"])["if_cancelled"] is None  # not paid yet
    client.post("/v1/upi-payments/i-have-paid", headers=pg["tenant"]["h"], json={"payment_id": o["id"]})
    assert mine(client, pg, accepted["ref"])["if_cancelled"] == "owner_refunds_upi"  # said paid, owner checking
    client.post("/v1/upi-payments/received", headers=world["owner"]["h"], json={"payment_id": o["id"]})
    assert mine(client, pg, accepted["ref"])["if_cancelled"] == "owner_refunds_upi"
    r = cancel(client, pg, accepted, {"reason_code": "plans_changed"})
    assert r.status_code == 200, r.text
    assert r.json()["payment_status"] is None  # not "paid online": the UPI payment has its own card
    [mine_upi] = [x for x in client.get("/v1/me/upi-payments", headers=pg["tenant"]["h"]).json()["items"]
                  if x["ref"] == o["ref"]]
    assert (mine_upi["late"], mine_upi["late_because"]) == (True, "cancelled")
    # The owner is asked to send it back: it is on their after-the-fact list, to record the refund.
    late = client.get("/v1/upi-payments/late", headers=world["owner"]["h"]).json()["items"]
    assert [i["ref"] for i in late] == [o["ref"]]


def test_marked_received_by_the_owner_is_settled_with_the_owner(client, db, world, pg, accepted):  # noqa: F811
    r = client.post(f"/v1/owner/bookings/{accepted['id']}/mark-paid", headers=world["owner"]["h"],
                    json={"reference": "Cash 2 Dec"})
    assert r.status_code == 200, r.text
    assert mine(client, pg, accepted["ref"])["if_cancelled"] == "owner_refunds_direct"


def test_another_tenant_cannot_cancel_or_see_it(client, db, world, pg, accepted):  # noqa: F811
    other = make_user(db, "+919000300088", "Divya Rao", [("tenant", None)])
    r = client.post(f"/v1/bookings/{accepted['id']}/cancel", headers=other["h"], json={"reason_code": "too_far"})
    assert r.status_code == 404
    assert client.get("/v1/me/bookings", headers=other["h"]).json()["items"] == []
