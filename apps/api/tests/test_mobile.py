"""Phase 10, the phone app (docs/adr/0024): push tokens live only as long as the session that registered
them, real pushes for visits and bookings with a deep link, and Idempotency-Key for owner actions the app
queues while offline."""
import json
import uuid
from datetime import date, timedelta

import psycopg
import pytest
from psycopg.rows import dict_row

from app.notifications.adapters import OutgoingMessage, PushTokenGone
from app.notifications.catalog import CATALOG, REQUEST_EVENTS
from app.notifications.fcm import FcmPushAdapter
from app.notifications.service import drain
from jobs import cleanup
from tests.conftest import TEST_DSN, make_user, resident
from tests.test_bookings import booking_body, pg  # noqa: F401  (fixture)

TOKEN = "fcmtoken_phone_one:APA91bExampleExampleExample"


def register(client, who, token=TOKEN, platform="android"):
    return client.post("/v1/me/push-tokens", headers=who["h"], json={"token": token, "platform": platform})


def live(db, token=TOKEN):
    return db.execute("SELECT count(*) FROM live_push_tokens WHERE token = %s", (token,)).fetchone()[0] == 1


def pushes(db, event):
    return db.execute("""SELECT to_address FROM notifications_outbox WHERE event_key = %s AND channel = 'push_expo'
                         ORDER BY id""", (event,)).fetchall()


# --- push tokens follow the session ---------------------------------------------------------------------

def test_a_push_token_lives_only_as_long_as_its_session(client, db, world):
    tenant = make_user(db, "+919000300050", "Ravi", [("tenant", None)])
    assert register(client, tenant).status_code == 201
    assert live(db)
    session = db.execute("SELECT session_id FROM push_tokens WHERE token = %s", (TOKEN,)).fetchone()[0]
    assert session == tenant["session_id"]
    # Logout ends the session: no more pushes to that phone.
    assert client.post("/v1/auth/logout", headers=tenant["h"]).status_code == 200
    assert not live(db)

    # Sign in again on the same phone (a new session) and register: live again, for the new session.
    again = make_user(db, "+919000300051", "Ravi 2", [("tenant", None)])
    register(client, again)
    assert live(db)
    assert db.execute("SELECT user_id FROM push_tokens WHERE token = %s", (TOKEN,)).fetchone()[0] == again["id"]
    # Sessions ended by someone else (e.g. after a contact change) stop pushes too.
    db.execute("UPDATE auth_sessions SET revoked_at = now() WHERE id = %s", (again["session_id"],))
    assert not live(db)
    # A token not tied to a session can't be live, even in raw SQL.
    with pytest.raises(psycopg.errors.CheckViolation):
        db.execute("INSERT INTO push_tokens (user_id, token, platform) VALUES (%s, %s, 'ios')",
                   (again["id"], "fcmtoken_x:APA91bExampleExampleExample"))


def test_unregister_stops_pushes_and_only_for_your_own_token(client, db, world):
    a = make_user(db, "+919000300052", "A", [("tenant", None)])
    b = make_user(db, "+919000300053", "B", [("tenant", None)])
    register(client, a)
    r = client.post("/v1/me/push-tokens/unregister", headers=b["h"], json={"token": TOKEN})
    assert r.json() == {"removed": False} and live(db)  # someone else's token: untouched
    r = client.post("/v1/me/push-tokens/unregister", headers=a["h"], json={"token": TOKEN})
    assert r.json() == {"removed": True} and not live(db)
    assert client.post("/v1/me/push-tokens/unregister", json={"token": TOKEN}).status_code == 401


def test_every_signed_in_phone_gets_the_push_once(client, db, world, pg):  # noqa: F811
    """An owner signed in on two phones gets a new request to book on both (v8 re-test, 2026-12-31: only one
    phone did, because both phones' outbox rows shared one dedupe key and the second was dropped)."""
    owner, phone_two = world["owner"], "fcmtoken_phone_two:APA91bExampleExampleExample"
    register(client, owner)
    register(client, owner, token=phone_two)
    b = client.post("/v1/bookings", headers=pg["tenant"]["h"], json=booking_body(pg)).json()
    sent = db.execute("""SELECT to_address, dedupe_key FROM notifications_outbox
                         WHERE channel = 'push_expo' AND recipient_user_id = %s""", (owner["id"],)).fetchall()
    assert sorted(r[0] for r in sent) == sorted([TOKEN, phone_two])
    assert all(r[1] and TOKEN not in r[1] and phone_two not in r[1] for r in sent)  # no token in the key
    # Still deduplicated per phone: the same event again adds nothing.
    from app.notifications import notify
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        for _ in range(2):
            notify(c, event_key="booking.declined", channels=["push_expo"], language="en",
                   variables={"link": "https://example.test"}, user_id=owner["id"],
                   dedupe_key=f"test:{b['id']}:push")
    assert len(pushes(db, "booking.declined")) == 2


def test_booking_events_push_to_live_phones_with_a_link(client, db, world, pg):  # noqa: F811
    t, h = pg["tenant"], world["owner"]["h"]
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/decline", headers=h, json={"reason": "Full now"})
    assert pushes(db, "booking.declined") == []  # no app signed in: SMS/WhatsApp only
    register(client, t)
    b2 = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b2['id']}/decline", headers=h, json={"reason": "Full now"})
    assert pushes(db, "booking.declined") == [(TOKEN,)]
    sms = db.execute("SELECT count(*) FROM notifications_outbox WHERE event_key = 'booking.declined' "
                     "AND channel = 'sms_dlt'").fetchone()[0]
    assert sms == 2  # the push is in addition to the usual chain, never instead

    row = db.execute("""SELECT o.variables, t.subject, t.body FROM notifications_outbox o
                        JOIN notification_templates t ON t.id = o.template_id
                        WHERE o.event_key = 'booking.declined' AND o.channel = 'push_expo'""").fetchone()
    msg = OutgoingMessage(channel="push_expo", to=TOKEN, language="en", event_key="booking.declined",
                          provider_template_id=None, kind="session", subject=row[1], text="x", values=[],
                          variables=row[0], sensitive=False)
    payload = FcmPushAdapter.payload(msg)["message"]
    assert payload["data"]["event"] == "booking.declined"
    assert payload["data"]["url"].endswith(f"/bookings?ref={b2['ref']}")  # opens that request in the app
    assert "+91" not in json.dumps(payload["data"])
    # Lock-screen privacy: the push's outbox row holds only the link, and the text is the generic one.
    assert set(row[0]) == {"link"}
    assert row[1] == "NivasGo" and row[2] == "Your request to book was declined. Open NivasGo to see the reason."
    pg_name = db.execute("SELECT name FROM properties WHERE id = %s", (pg["id"],)).fetchone()[0]
    assert "Full now" not in row[2] and pg_name not in row[2]


def test_every_push_text_is_generic_with_no_variable_but_the_link(db):
    """Pushes show on the lock screen: every push-capable template has its own generic text (en + te) and
    renders with no variable except the link (no PG, amount, time, name or phone)."""
    push = [t for t in CATALOG if t.channel == "push_expo"]
    events = {t.event_key for t in push}
    assert set(REQUEST_EVENTS) <= events
    assert {(e, lang) for e in events for lang in ("en", "te", "hi")} == {(t.event_key, t.language) for t in push}
    sms = {(t.event_key, t.language): t.body for t in CATALOG if t.channel == "sms_dlt"}
    for t in push:
        assert set(t.variables) <= {"link"}, t.event_key
        assert "{" not in t.body and "{" not in (t.subject or ""), t.event_key
        assert t.body != sms.get((t.event_key, t.language)), t.event_key  # not the SMS text
        assert t.body.format() == t.body  # renders with nothing filled in
    # And what is in the database matches (sync_templates ran in the fixtures).
    rows = db.execute("""SELECT event_key, variables, body FROM notification_templates
                         WHERE channel = 'push_expo' AND active""").fetchall()
    assert rows and all(set(r[1]) <= {"link"} and "{" not in r[2] for r in rows)


def test_an_uninstalled_app_token_is_dropped(client, db, world, pg, monkeypatch):  # noqa: F811
    t = pg["tenant"]
    register(client, t)
    b = client.post("/v1/bookings", headers=t["h"], json=booking_body(pg)).json()
    client.post(f"/v1/owner/bookings/{b['id']}/decline", headers=world["owner"]["h"], json={"reason": "Full now"})
    db.execute("UPDATE notifications_outbox SET not_before = now()")

    class Gone:
        def send(self, msg):
            if msg.channel == "push_expo":
                raise PushTokenGone()
            return "ok"

    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        drain(c, {k: Gone() for k in ("sms_dlt", "whatsapp", "email_ses", "push_expo")})
    assert not live(db)
    assert db.execute("SELECT status, last_error FROM notifications_outbox WHERE channel = 'push_expo'"
                      ).fetchone() == ("failed", "DeviceNotRegistered")

    # The provider-side "gone" answers (404 UNREGISTERED and the like) are covered in test_fcm.py.


# --- Idempotency-Key ------------------------------------------------------------------------------------

@pytest.fixture()
def stay(client, world, girls_pg):
    r = client.post("/v1/stays/move-in", headers=world["owner"]["h"], json={
        "bed_id": girls_pg["r101"]["beds"][0]["id"], "resident": resident(), "deposit_paise": 900000})
    assert r.status_code == 201, r.text
    return r.json()


def payments(db, stay_id):
    return db.execute("SELECT count(*) FROM ledger_entries WHERE stay_id = %s AND entry_type = 'payment'",
                      (stay_id,)).fetchone()[0]


def test_a_cash_payment_sent_twice_with_one_key_is_recorded_once(client, db, world, stay):
    h, key = world["owner"]["h"], str(uuid.uuid4())
    body = {"stay_id": stay["id"], "amount_paise": 450000, "method": "cash"}
    first = client.post("/v1/ledger/payments", headers=h | {"Idempotency-Key": key}, json=body)
    again = client.post("/v1/ledger/payments", headers=h | {"Idempotency-Key": key}, json=body)
    assert first.status_code == again.status_code == 201
    assert first.json() == again.json() and payments(db, stay["id"]) == 1
    # The same key for a different request: refused, nothing recorded.
    other = client.post("/v1/ledger/payments", headers=h | {"Idempotency-Key": key}, json=body | {"amount_paise": 1})
    assert other.status_code == 422 and other.json()["code"] == "idempotency_key_reused"
    assert payments(db, stay["id"]) == 1
    # Without a key, two calls are two payments (as before).
    client.post("/v1/ledger/payments", headers=h, json=body)
    client.post("/v1/ledger/payments", headers=h, json=body)
    assert payments(db, stay["id"]) == 3
    # Keys are per person: the warden using the same key records their own payment.
    r = client.post("/v1/ledger/payments", headers=world["warden"]["h"] | {"Idempotency-Key": key}, json=body)
    assert r.status_code == 201 and r.json()["id"] != first.json()["id"] and payments(db, stay["id"]) == 4
    assert client.post("/v1/ledger/payments", headers=h | {"Idempotency-Key": "not-a-uuid"}, json=body
                       ).status_code == 422


def test_other_queued_owner_actions_replay_safely(client, db, world, stay, girls_pg):
    h = world["owner"]["h"]
    k = lambda: {"Idempotency-Key": str(uuid.uuid4())}  # noqa: E731
    notice_key = k()
    out = str(date.today() + timedelta(days=30))
    a = client.post(f"/v1/stays/{stay['id']}/notice", headers=h | notice_key, json={"expected_move_out_date": out})
    b = client.post(f"/v1/stays/{stay['id']}/notice", headers=h | notice_key, json={"expected_move_out_date": out})
    assert a.status_code == b.status_code == 200 and a.json() == b.json()
    pv = k()
    for _ in range(2):
        r = client.put(f"/v1/stays/{stay['id']}/police-verification", headers=h | pv, json={"status": "submitted"})
        assert r.status_code == 200 and r.json()["police_verification"] == "submitted"
    assert db.execute("SELECT count(*) FROM audit_log WHERE action = 'resident.police_verification'"
                      ).fetchone()[0] == 1
    pid, vk = girls_pg["property"]["id"], k()
    for _ in range(2):
        assert client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=h | vk).status_code == 201
    assert db.execute("SELECT count(*) FROM vacancy_confirmations WHERE property_id = %s", (pid,)).fetchone()[0] == 1
    # The same key on a different action is refused.
    r = client.post(f"/v1/properties/{pid}/vacancy/confirm", headers=h | pv)
    assert r.json()["code"] == "idempotency_key_reused"


def test_keys_are_kept_seven_days_and_removed_with_the_account(client, db, world, stay):
    h, key = world["owner"]["h"], str(uuid.uuid4())
    client.post("/v1/ledger/payments", headers=h | {"Idempotency-Key": key},
                json={"stay_id": stay["id"], "amount_paise": 100, "method": "cash"})
    assert db.execute("SELECT count(*) FROM idempotency_keys").fetchone()[0] == 1
    db.execute("UPDATE idempotency_keys SET created_at = now() - interval '8 days'")
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        assert cleanup.run(c)["idempotency_keys"] == 1
    assert db.execute("SELECT count(*) FROM idempotency_keys").fetchone()[0] == 0
