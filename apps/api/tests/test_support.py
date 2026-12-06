"""Sections 3b, 3e, 3g: Contact us tickets, the grievance form, the owner-app waitlist. Personal data: only
support roles read it (audit-logged); the public gets the ticket number only.

Srini's rules (2026-12-03): Turnstile on the anonymous forms; per-IP and per-contact limits; the overall volume
alerts admins instead of blocking; an anonymous ticket never sends an SMS; the app waitlist is double opt-in."""
import re
import secrets
import types

import httpx2
import pytest
from fastapi.testclient import TestClient

from app.config import Settings, _cidrs, check_production_settings, settings
from app.integrations import turnstile
from app.main import app
from app.routers import support
from tests.conftest import make_user

TICKET = {"name": "Priya Reddy", "email": "priya@example.com", "topic": "booking", "booking_ref": "BK-12",
          "message": "The owner has not replied to my visit request for two days.", "language": "en",
          "turnstile_token": "ok"}


@pytest.fixture(autouse=True)
def cloudflare(monkeypatch):
    """Cloudflare's siteverify, stubbed: token "ok" passes, anything else fails; `down` makes it unreachable."""
    state = {"down": False, "calls": []}

    def fake_post(data):
        state["calls"].append(data)
        if state["down"]:
            raise httpx2.ConnectError("unreachable")
        return {"success": data["response"] == "ok"}

    monkeypatch.setattr(turnstile, "_post", fake_post)
    return state


def outbox(db):
    return db.execute("SELECT event_key, channel::text, to_address FROM notifications_outbox ORDER BY created_at"
                      ).fetchall()


def test_ticket_is_stored_and_acknowledged_by_email_with_its_number(client, db, cloudflare):
    r = client.post("/v1/public/support-tickets", json=TICKET)
    assert r.status_code == 201, r.text
    body = r.json()
    assert set(body) == {"ref"} and re.fullmatch(r"NG-[0-9A-Z]{6}", body["ref"])  # nothing else comes back
    row = db.execute("SELECT topic, name, email, phone, booking_ref, status FROM support_tickets").fetchone()
    assert row == ("booking", "Priya Reddy", "priya@example.com", None, "BK-12", "open")
    assert outbox(db) == [("support.ack", "email_ses", "priya@example.com")]
    assert cloudflare["calls"][0]["response"] == "ok"


def test_an_anonymous_ticket_never_sends_an_sms(client, db):
    r = client.post("/v1/public/support-tickets", json=TICKET | {"email": None, "phone": "+919000400011",
                                                                   "language": "te", "topic": "grievance"})
    assert r.status_code == 201 and r.json()["ref"]  # the number is shown on screen
    assert outbox(db) == []                          # the typed number is not verified: no SMS
    r = client.post("/v1/public/support-tickets", json=TICKET | {"email": None})
    assert r.status_code == 422 and r.json()["code"] == "contact_required"
    assert client.post("/v1/public/support-tickets", json=TICKET | {"message": "short"}).status_code == 422


def test_a_logged_in_person_gets_the_sms_on_their_verified_mobile_and_no_turnstile(client, db, cloudflare):
    me = make_user(db, "+919000200510", "Logged In")
    r = client.post("/v1/public/support-tickets", headers=me["h"],
                    json=TICKET | {"email": None, "phone": "+919000400099", "turnstile_token": None})
    assert r.status_code == 201
    assert outbox(db) == [("support.ack", "sms_dlt", "+919000200510")]  # the account's number, not the typed one
    assert cloudflare["calls"] == []


def test_turnstile_is_required_and_checked(client, db, cloudflare):
    for token in (None, "", "forged"):
        r = client.post("/v1/public/support-tickets", json=TICKET | {"turnstile_token": token})
        assert r.status_code == 400 and r.json()["code"] == "captcha_failed"
    cloudflare["down"] = True
    r = client.post("/v1/public/support-tickets", json=TICKET)
    assert r.status_code == 503 and r.json()["code"] == "captcha_unavailable"
    r = client.post("/v1/public/app-waitlist", json={"email": "a@example.com", "turnstile_token": "forged"})
    assert r.status_code == 503  # still down
    cloudflare["down"] = False
    r = client.post("/v1/public/app-waitlist", json={"email": "a@example.com", "turnstile_token": "forged"})
    assert r.status_code == 400 and r.json()["code"] == "captcha_failed"
    assert db.execute("SELECT count(*) FROM support_tickets").fetchone()[0] == 0
    assert db.execute("SELECT count(*) FROM integration_events WHERE service = 'turnstile' AND NOT ok"
                      ).fetchone()[0] >= 1


def test_production_refuses_turnstile_test_keys():
    problems = check_production_settings(Settings(app_env="production"))
    assert any("TURNSTILE_SECRET_KEY" in p for p in problems)
    real = Settings(app_env="production", turnstile_secret_key="0x4AAAAAAA-real-secret-from-cloudflare")
    assert not any("TURNSTILE_SECRET_KEY" in p for p in check_production_settings(real))


def test_rate_limited_per_contact(client):
    for _ in range(3):
        assert client.post("/v1/public/support-tickets", json=TICKET).status_code == 201
    r = client.post("/v1/public/support-tickets", json=TICKET)
    assert r.status_code == 429 and r.json()["code"] == "rate_limited"
    other = TICKET | {"email": "someone.else@example.com"}
    assert client.post("/v1/public/support-tickets", json=other).status_code == 201


def test_rate_limited_per_visitor_ip_behind_the_web_server(db, monkeypatch):
    monkeypatch.setattr(settings, "trusted_proxy_cidrs", _cidrs("10.0.0.0/16"))
    with TestClient(app, client=("10.0.3.7", 50000)) as web:
        def send(n: int, ip: str) -> int:
            return web.post("/v1/public/support-tickets", headers={"X-Forwarded-For": ip},
                            json=TICKET | {"email": f"person{n}@example.com"}).status_code
        assert [send(n, "198.51.100.10") for n in range(5)] == [201] * 5
        assert send(5, "198.51.100.10") == 429   # this visitor: 5 an hour, whatever contact they type
        assert send(6, "198.51.100.20") == 201   # another visitor is not affected


def test_the_overall_volume_alerts_admins_and_blocks_no_one(db, monkeypatch):
    monkeypatch.setattr(support, "ALL_TICKETS_ALERT", 2)
    monkeypatch.setattr(settings, "trusted_proxy_cidrs", _cidrs("10.0.0.0/16"))
    admin = make_user(db, "+919000200520", "Admin", [("platform_admin", None)], mfa=True)
    db.execute("UPDATE users SET email = 'admin@example.com', email_verified_at = now() WHERE id = %s",
               (admin["id"],))
    with TestClient(app, client=("10.0.3.7", 50000)) as web:
        for n in range(4):
            r = web.post("/v1/public/support-tickets", headers={"X-Forwarded-For": f"198.51.100.{n + 1}"},
                         json=TICKET | {"email": f"p{n}@example.com"})
            assert r.status_code == 201
    alerts = [o for o in outbox(db) if o[0] == "admin.support_flood"]
    assert alerts == [("admin.support_flood", "email_ses", "admin@example.com")]  # once this hour


def test_only_support_reads_tickets_and_every_read_is_audited(client, db):
    ref = client.post("/v1/public/support-tickets", json=TICKET).json()["ref"]
    support_user = make_user(db, "+919000200501", "Support", [("support", None)], mfa=True)
    tenant = make_user(db, "+919000200502", "Tenant")
    no_totp = make_user(db, "+919000200503", "Support2", [("support", None)])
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


@pytest.fixture()
def fixed_secrets(monkeypatch):
    fake = types.SimpleNamespace(token_urlsafe=lambda n: "link-token-" + "a" * 32, randbelow=lambda n: 123456,
                                 choice=secrets.choice)
    monkeypatch.setattr(support, "secrets", fake)


def test_waitlist_by_email_is_confirmed_by_the_link(client, db, fixed_secrets):
    r = client.post("/v1/public/app-waitlist", json={"email": "Owner@Example.com", "turnstile_token": "ok"})
    assert r.status_code == 201 and r.json() == {"recorded": True, "confirm_by": "email_link"}
    assert outbox(db) == [("app_waitlist.confirm", "email_ses", "Owner@Example.com")]
    assert db.execute("SELECT confirmed_at FROM app_waitlist").fetchone()[0] is None
    assert db.execute("SELECT confirm_hash FROM app_waitlist").fetchone()[0] != "link-token-" + "a" * 32  # hashed
    bad = client.post("/v1/public/app-waitlist/confirm", json={"token": "wrong"})
    assert bad.status_code == 400 and bad.json()["code"] == "confirm_invalid"
    ok = client.post("/v1/public/app-waitlist/confirm", json={"token": "link-token-" + "a" * 32})
    assert ok.status_code == 200 and ok.json() == {"confirmed": True}
    assert db.execute("SELECT confirmed_at IS NOT NULL FROM app_waitlist").fetchone()[0]
    # Asking again with the same address (any case): same answer, still one row, nothing new sent.
    again = client.post("/v1/public/app-waitlist", json={"email": "owner@example.com", "turnstile_token": "ok"})
    assert again.status_code == 201 and len(outbox(db)) == 1
    assert db.execute("SELECT count(*) FROM app_waitlist").fetchone()[0] == 1


def test_waitlist_by_mobile_is_confirmed_by_the_code_with_five_tries(client, db, fixed_secrets):
    r = client.post("/v1/public/app-waitlist", json={"phone": "+919000400012", "turnstile_token": "ok"})
    assert r.json()["confirm_by"] == "sms_code"
    assert outbox(db) == [("app_waitlist.code", "sms_dlt", "+919000400012")]
    for _ in range(5):
        wrong = client.post("/v1/public/app-waitlist/confirm", json={"phone": "+919000400012", "code": "000000"})
        assert wrong.status_code == 400
    late = client.post("/v1/public/app-waitlist/confirm", json={"phone": "+919000400012", "code": "123456"})
    assert late.status_code == 400  # out of tries: ask again for a new code
    client.post("/v1/public/app-waitlist", json={"phone": "+919000400012", "turnstile_token": "ok"})
    ok = client.post("/v1/public/app-waitlist/confirm", json={"phone": "+919000400012", "code": "123456"})
    assert ok.status_code == 200
    both = client.post("/v1/public/app-waitlist", json={"phone": "+919000400013", "email": "a@example.com",
                                                        "turnstile_token": "ok"})
    assert both.status_code == 422 and both.json()["code"] == "contact_required"


def test_only_confirmed_entries_can_be_notified_and_unconfirmed_go_after_7_days(client, db, fixed_secrets):
    client.post("/v1/public/app-waitlist", json={"email": "late@example.com", "turnstile_token": "ok"})
    client.post("/v1/public/app-waitlist", json={"phone": "+919000400014", "turnstile_token": "ok"})
    client.post("/v1/public/app-waitlist/confirm", json={"phone": "+919000400014", "code": "123456"})
    with pytest.raises(Exception, match="check"):  # the database refuses a launch notice to an unconfirmed entry
        with db.transaction():
            db.execute("UPDATE app_waitlist SET notified_at = now() WHERE email IS NOT NULL")
    db.execute("UPDATE app_waitlist SET created_at = now() - interval '8 days'")
    assert support.purge_expired(db)["app_waitlist_deleted"] == 1
    assert db.execute("SELECT phone FROM app_waitlist").fetchall() == [("+919000400014",)]


def test_retention_deletes_old_closed_tickets_only(client, db):
    client.post("/v1/public/support-tickets", json=TICKET)
    client.post("/v1/public/support-tickets", json=TICKET | {"email": "b@example.com"})
    db.execute("UPDATE support_tickets SET status = 'closed', closed_at = now() - interval '400 days', "
               "close_note = 'done' WHERE email = 'priya@example.com'")
    assert support.purge_expired(db)["support_tickets_deleted"] == 1
    assert db.execute("SELECT email FROM support_tickets").fetchall() == [("b@example.com",)]
