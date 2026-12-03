"""Sections 3b, 3e, 3g: Contact us tickets, the grievance form, the owner-app waitlist. Personal data: only
support roles read it (audit-logged); the public gets the ticket number only."""
import re

from app.routers import support
from tests.conftest import make_user

TICKET = {"name": "Priya Reddy", "email": "priya@example.com", "topic": "booking", "booking_ref": "BK-12",
          "message": "The owner has not replied to my visit request for two days.", "language": "en"}


def test_ticket_is_stored_and_acknowledged_with_its_number(client, db):
    r = client.post("/v1/public/support-tickets", json=TICKET)
    assert r.status_code == 201, r.text
    body = r.json()
    assert set(body) == {"ref"} and re.fullmatch(r"NG-[0-9A-Z]{6}", body["ref"])  # nothing else comes back
    row = db.execute("SELECT topic, name, email, phone, booking_ref, status FROM support_tickets").fetchone()
    assert row == ("booking", "Priya Reddy", "priya@example.com", None, "BK-12", "open")
    ack = db.execute("SELECT event_key, channel::text, to_address, variables FROM notifications_outbox").fetchall()
    assert ack == [("support.ack", "email_ses", "priya@example.com", {"ref": body["ref"]})]


def test_phone_only_gets_an_sms_and_a_contact_is_required(client, db):
    r = client.post("/v1/public/support-tickets", json=TICKET | {"email": None, "phone": "+919876500011",
                                                                   "language": "te", "topic": "grievance"})
    assert r.status_code == 201
    assert db.execute("SELECT channel::text, language FROM notifications_outbox").fetchone() == ("sms_dlt", "te")
    r = client.post("/v1/public/support-tickets", json=TICKET | {"email": None})
    assert r.status_code == 422 and r.json()["code"] == "contact_required"
    assert client.post("/v1/public/support-tickets", json=TICKET | {"message": "short"}).status_code == 422


def test_rate_limited_per_contact(client):
    for _ in range(3):
        assert client.post("/v1/public/support-tickets", json=TICKET).status_code == 201
    r = client.post("/v1/public/support-tickets", json=TICKET)
    assert r.status_code == 429 and r.json()["code"] == "rate_limited"
    other = TICKET | {"email": "someone.else@example.com"}
    assert client.post("/v1/public/support-tickets", json=other).status_code == 201


def test_only_support_reads_tickets_and_every_read_is_audited(client, db):
    ref = client.post("/v1/public/support-tickets", json=TICKET).json()["ref"]
    support_user = make_user(db, "+919800000501", "Support", [("support", None)], mfa=True)
    tenant = make_user(db, "+919800000502", "Tenant")
    no_totp = make_user(db, "+919800000503", "Support2", [("support", None)])
    assert client.get("/v1/admin/support-tickets", headers=tenant["h"]).status_code == 403
    assert client.get("/v1/admin/support-tickets", headers=no_totp["h"]).status_code in (401, 403)
    page = client.get("/v1/admin/support-tickets", headers=support_user["h"]).json()
    assert [t["ref"] for t in page["items"]] == [ref]
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'admin.support.list'").fetchone()[0] == 1

    tid = page["items"][0]["id"]
    r = client.post(f"/v1/admin/support-tickets/{tid}/close", headers=support_user["h"],
                    json={"note": "Called the owner; visit confirmed."})
    assert r.status_code == 200 and r.json()["status"] == "closed"
    again = client.post(f"/v1/admin/support-tickets/{tid}/close", headers=support_user["h"], json={"note": "x2"})
    assert again.status_code == 404
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'admin.support.close'").fetchone()[0] == 1
    closed = client.get("/v1/admin/support-tickets", params={"status": "closed"}, headers=support_user["h"]).json()
    assert closed["items"][0]["close_note"] == "Called the owner; visit confirmed."


def test_waitlist_once_per_contact_and_one_contact_only(client, db):
    for _ in range(2):
        r = client.post("/v1/public/app-waitlist", json={"phone": "+919876500012"})
        assert r.status_code == 201 and r.json() == {"recorded": True}
    assert db.execute("SELECT count(*) FROM app_waitlist").fetchone()[0] == 1
    both = client.post("/v1/public/app-waitlist", json={"phone": "+919876500013", "email": "a@example.com"})
    assert both.status_code == 422 and both.json()["code"] == "contact_required"


def test_retention_deletes_old_closed_tickets_only(client, db):
    client.post("/v1/public/support-tickets", json=TICKET)
    client.post("/v1/public/support-tickets", json=TICKET | {"email": "b@example.com"})
    db.execute("UPDATE support_tickets SET status = 'closed', closed_at = now() - interval '400 days', "
               "close_note = 'done' WHERE email = 'priya@example.com'")
    assert support.purge_expired(db)["support_tickets_deleted"] == 1
    assert db.execute("SELECT email FROM support_tickets").fetchall() == [("b@example.com",)]
