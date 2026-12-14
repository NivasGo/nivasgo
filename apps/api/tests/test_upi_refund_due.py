"""UPI refunds due (migration 072): a Pay by UPI booking amount the owner received holding no booking is a refund due.
It shows on the owner's Today until recorded, the owners are reminded at 2 and 4 days, at 7 days it is escalated to
support (the tenant is told, en + te) and the operator's booking amounts go through the gateway only until support
clears it, audit-logged."""
from datetime import UTC, datetime, timedelta

import psycopg
import pytest
from psycopg.rows import dict_row

from app import clock
from app import upi_payments as upi
from app.config import settings
from tests.conftest import TEST_DSN
from tests.test_bookings import booking_body, pg, run_expiry  # noqa: F401  (pg is a fixture)
from tests.test_upi_after_the_fact import late  # noqa: F401  (a fixture)
from tests.test_upi_ids import accepted, outbox  # noqa: F401  (accepted is a fixture)
from tests.test_upi_payments import booking_type

ADMIN_LIST = "/v1/admin/upi-refund-escalations"


def followups(days: float) -> dict:
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        out = upi.refund_followups(c, now=datetime.now(UTC) + timedelta(days=days))
        c.commit()
    return out


def needs(client, who):
    r = client.get("/v1/owner/today", headers=who["h"])
    assert r.status_code == 200, r.text
    return [i for i in r.json()["needs_you_now"]["items"] if i["kind"] == "upi_refund"]


def test_today_shows_the_refund_due_to_owners_only_until_recorded(client, db, world, pg, late):  # noqa: F811
    [item] = needs(client, world["owner"])
    assert (item["ref"], item["amount_paise"], item["first_name"], item["refund_reason"], item["escalated"],
            item["actions"], item["days"]) == (late["ref"], late["amount_paise"], "Priya", "no_bed_held", False,
                                               ["record_refund"], 0)
    assert needs(client, world["warden"]) == [] and needs(client, world["other_owner"]) == []
    # Recording it (a ready reason) takes it off Today; the tenant reads the reason in their language.
    db.execute("UPDATE users SET language = 'te' WHERE id = %s", (pg["tenant"]["id"],))
    r = client.post("/v1/upi-payments/record-refund", headers=world["owner"]["h"],
                    json={"payment_id": late["id"], "reason_code": "no_bed_held"})
    assert r.status_code == 201, r.text
    assert needs(client, world["owner"]) == []
    sms = [v for _, v, _ in outbox(db, "payment.refund")]
    assert sms and all(upi.REFUND_REASONS["no_bed_held"][1] in v for v in sms)
    mine = client.get("/v1/me/upi-payments", headers=pg["tenant"]["h"]).json()["items"][0]
    assert (mine["status"], mine["refund_reason_code"], mine["refund_escalated"]) == ("refunded", "no_bed_held", False)
    assert db.execute("SELECT reason, reason_code FROM refunds").fetchone() == \
        (upi.REFUND_REASONS["no_bed_held"][0], "no_bed_held")


def test_record_refund_takes_one_reason(client, db, world, pg, late):  # noqa: F811
    url = "/v1/upi-payments/record-refund"
    for body in ({}, {"reason": "abc"}, {"reason_code": "no_bed_held", "reason": "Sent it back"},
                 {"reason_code": "changed_mind"}):
        r = client.post(url, headers=world["owner"]["h"], json={"payment_id": late["id"], **body})
        assert r.status_code == 422, (body, r.text)
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("""INSERT INTO refunds (payment_order_id, amount_paise, reason, reason_code, status, payment_method)
                      VALUES (%s, 1, 'x y z', 'other', 'processed', 'upi_direct')""", (late["id"],))


def test_owners_are_reminded_at_2_and_4_days_once_each(client, db, world, pg, late):  # noqa: F811
    assert followups(1) == {"reminded": 0, "escalated": 0}
    assert followups(2.1) == {"reminded": 1, "escalated": 0}  # the one owner, not the warden
    assert followups(2.5) == {"reminded": 0, "escalated": 0}  # once per step
    assert followups(4.1) == {"reminded": 1, "escalated": 0}
    assert followups(4.2) == {"reminded": 0, "escalated": 0}
    told = {r for _, _, r in outbox(db, "upi.refund_due")}
    assert told == {world["owner"]["id"]}
    assert all(late["ref"] in v for _, v, _ in outbox(db, "upi.refund_due"))
    [item] = needs(client, world["owner"])
    assert item["escalated"] is False


def test_at_7_days_support_takes_it_up_and_booking_amounts_go_online_only(client, db, world, pg, late):  # noqa: F811
    assert booking_type(client, world)["upi"]["offered"] is True
    db.execute("UPDATE users SET language = 'te' WHERE id = %s", (pg["tenant"]["id"],))
    assert followups(7.1) == {"reminded": 0, "escalated": 1}
    assert followups(8) == {"reminded": 0, "escalated": 0}  # one escalation per payment
    assert db.execute("SELECT count(*) FROM upi_refund_escalations WHERE cleared_at IS NULL").fetchone()[0] == 1
    # The tenant is told in their language; the owners too.
    tenant_msgs = outbox(db, "upi.refund_escalated")
    assert tenant_msgs and all(r == pg["tenant"]["id"] and late["ref"] in v for _, v, r in tenant_msgs)
    te = db.execute("""SELECT count(*) FROM notifications_outbox WHERE event_key = 'upi.refund_escalated'
                       AND language = 'te'""").fetchone()[0]
    assert te >= 1
    assert {r for _, _, r in outbox(db, "upi.refund_escalated_owner")} == {world["owner"]["id"]}
    a = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'upi_refund.escalated'").fetchone()
    assert a[0] is None and a[1]["ref"] == late["ref"] and a[1]["days"] == 7
    # Today marks it; the tenant's card says support is on it.
    assert needs(client, world["owner"])[0]["escalated"] is True
    mine = client.get("/v1/me/upi-payments", headers=pg["tenant"]["h"]).json()["items"][0]
    assert mine["refund_escalated"] is True
    # Booking amounts by UPI stop (whatever the switches and the track record say); online is offered instead.
    t = booking_type(client, world)
    assert t["upi"] == {"offered": False, "reason": "upi_refund_overdue"} and t["online"]["offered"] is True
    b2 = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg))
    assert b2.status_code in (200, 201), b2.text

    # Support lists and clears it, with a reason (audit-logged); owners and wardens can't.
    for who in ("owner", "warden"):
        assert client.get(ADMIN_LIST, headers=world[who]["h"]).status_code == 403
    [x] = client.get(ADMIN_LIST, headers=world["admin"]["h"]).json()["items"]
    assert (x["payment_ref"], x["refunded"], x["payer_first_name"]) == (late["ref"], False, "Priya")
    assert db.execute("SELECT 1 FROM audit_log WHERE action = 'admin.upi_refund_escalations.list'").fetchone()
    clear = f"{ADMIN_LIST}/{x['id']}/clear"
    r = client.post(clear, headers=world["owner"]["h"], json={"reason": "Owner showed the refund"})
    assert r.status_code == 403
    assert client.post(clear, headers=world["admin"]["h"], json={"reason": "  ok "}).status_code == 422
    r = client.post(clear, headers=world["admin"]["h"], json={"reason": "Called both; refund sent on 10 Dec"})
    assert r.status_code == 200, r.text
    assert r.json()["cleared_at"] and r.json()["clear_reason"] == "Called both; refund sent on 10 Dec"
    a = db.execute("SELECT actor_id, detail FROM audit_log WHERE action = 'upi_refund.escalation_cleared'")
    actor, detail = a.fetchone()
    assert actor == world["admin"]["id"] and detail["operator_id"] == str(world["operator_id"])
    # The owner never recorded it, so clearing records it: one RF- refund by support, the tenant told (te).
    assert r.json()["refunded"] is True and r.json()["refund_recorded_by_support"] is True
    assert r.json()["refund_ref"].startswith("RF-")
    f = db.execute("""SELECT f.reason_code, f.created_by, f.payment_method, f.amount_paise, o.status, o.amount_paise
                      FROM refunds f JOIN payment_orders o ON o.id = f.payment_order_id WHERE o.ref = %s""",
                   (late["ref"],)).fetchall()
    assert len(f) == 1 and f[0][:3] == ("support_recorded", world["admin"]["id"], "upi_direct")
    assert f[0][3] == f[0][5] and f[0][4] == "refunded"
    assert detail["refund_recorded"] is True
    told = db.execute("""SELECT language, variables::text FROM notifications_outbox WHERE event_key = 'payment.refund'
                         AND recipient_user_id = %s""", (pg["tenant"]["id"],)).fetchall()
    assert told and all(lang == "te" and "NivasGo సపోర్ట్" in body for lang, body in told)
    assert client.post(clear, headers=world["admin"]["h"], json={"reason": "Again, twice"}).status_code == 404
    assert client.get(ADMIN_LIST, headers=world["admin"]["h"]).json()["items"] == []
    assert [i["id"] for i in client.get(f"{ADMIN_LIST}?state=cleared", headers=world["admin"]["h"]).json()["items"]] \
        == [x["id"]]
    assert booking_type(client, world)["upi"]["offered"] is True
    # Recorded, so it is no longer due on Today and never escalated again.
    assert followups(9) == {"reminded": 0, "escalated": 0}
    assert needs(client, world["owner"]) == []


def test_the_database_keeps_escalations(client, db, world, pg, late):  # noqa: F811
    followups(7.1)
    [esc] = db.execute("SELECT id FROM upi_refund_escalations").fetchall()
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("DELETE FROM upi_refund_escalations")
    with pytest.raises(psycopg.Error):
        db.execute("UPDATE upi_refund_escalations SET cleared_at = now()")  # cleared needs who and why
    db.execute("UPDATE upi_refund_escalations SET cleared_at = now(), cleared_by = %s, clear_reason = 'Checked it'",
               (world["admin"]["id"],))
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("UPDATE upi_refund_escalations SET clear_reason = 'Changed my mind' WHERE id = %s", (esc[0],))


def test_the_test_clock_moves_the_escalation(client, db, world, pg, late, monkeypatch):  # noqa: F811
    """Local/QA only (TEST_CLOCK=1): the jobs run at the clock's time, so the 7-day escalation shows without
    editing data (python -m jobs.test_clock advance 7; run upi_refund_followups)."""
    monkeypatch.setattr(settings, "test_clock", True)
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert upi.refund_followups(c) == {"reminded": 0, "escalated": 0}
        clock.advance(c, int(7.1 * 86_400))
        assert clock.now(c) - datetime.now(UTC) > timedelta(days=7)
        assert upi.refund_followups(c) == {"reminded": 0, "escalated": 1}
        clock.reset(c)
        assert abs(clock.now(c) - datetime.now(UTC)) < timedelta(minutes=1)
        c.commit()
    assert needs(client, world["owner"])[0]["escalated"] is True


def test_clearing_records_no_refund_when_the_payment_confirmed_the_booking(client, db, world, pg, late):  # noqa: F811
    assert followups(7.1) == {"reminded": 0, "escalated": 1}
    # The owner accepts the late payment after all: it confirms the booking, so nothing is due back.
    r = client.post("/v1/upi-payments/late/confirm-booking", headers=world["owner"]["h"],
                    json={"payment_id": late["id"]})
    assert r.status_code == 200, r.text
    [x] = client.get(ADMIN_LIST, headers=world["admin"]["h"]).json()["items"]
    r = client.post(f"{ADMIN_LIST}/{x['id']}/clear", headers=world["admin"]["h"],
                    json={"reason": "Owner accepted the payment; booking stands"})
    assert r.status_code == 200, r.text
    x = r.json()
    assert (x["refunded"], x["refund_ref"], x["refund_recorded_by_support"]) == (False, None, False)
    assert db.execute("SELECT count(*) FROM refunds").fetchone()[0] == 0
    assert db.execute("SELECT status FROM payment_orders WHERE id = %s", (late["id"],)).fetchone()[0] == "paid"
    a = db.execute("SELECT detail FROM audit_log WHERE action = 'upi_refund.escalation_cleared'").fetchone()[0]
    assert a["refund_recorded"] is False


def test_a_cleared_escalation_no_longer_says_support_is_on_it(client, db, world, pg, late):  # noqa: F811
    """Phone walk 2026-12-14: an escalation cleared while the refund is still due (support cleared it without
    recording a refund) must not keep telling the owner "booking amounts online only", nor the tenant that support
    is on it: Pay by UPI is back for booking amounts (pay_options.refund_escalated ignores cleared rows too)."""
    followups(7.1)
    assert needs(client, world["owner"])[0]["escalated"] is True
    db.execute("UPDATE upi_refund_escalations SET cleared_at = now(), cleared_by = %s, clear_reason = 'Checked it'",
               (world["admin"]["id"],))
    [item] = needs(client, world["owner"])
    assert (item["ref"], item["escalated"]) == (late["ref"], False)
    mine = client.get("/v1/me/upi-payments", headers=pg["tenant"]["h"]).json()["items"][0]
    assert mine["refund_escalated"] is False
    assert booking_type(client, world)["upi"]["offered"] is True
