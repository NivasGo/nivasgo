import hashlib
import hmac
import json

import pytest

from app.config import Settings
from app.notifications.adapters import LogAdapter
from app.notifications.service import drain
from app.whatsapp.parser import parse_intent
from tests.conftest import resident

SECRET = b"test-secret"


def wa_payload(msg_id, phone, text):
    return {"entry": [{"changes": [{"value": {"messages": [
        {"id": msg_id, "from": phone.lstrip("+"), "type": "text", "text": {"body": text}}]}}]}]}


def post(client, payload, secret=SECRET):
    raw = json.dumps(payload).encode()
    sig = "sha256=" + hmac.new(secret, raw, hashlib.sha256).hexdigest()
    return client.post("/webhooks/whatsapp", content=raw,
                       headers={"X-Hub-Signature-256": sig, "Content-Type": "application/json"})


def outbox(db):
    """Bot replies now live in notifications_outbox (whatsapp.bot_reply session messages)."""
    return [r[0] for r in db.execute(
        "SELECT variables->>'text' FROM notifications_outbox WHERE event_key = 'whatsapp.bot_reply' ORDER BY id")]


@pytest.mark.parametrize("text,intent", [
    ("ఖాళీ", "vacancy"), ("ఖాళీలు ఎన్ని?", "vacancy"), ("Khali beds?", "vacancy"),
    ("అవును", "confirm"), ("avunu", "confirm"), ("YES!", "confirm"),
    ("బకాయి", "dues"), ("baaki list", "dues"), ("pending", "dues"),
    ("నమస్తే", "help"), ("what is this", "unknown"),
])
def test_parser_handles_telugu_and_tenglish(text, intent):
    assert parse_intent(text) == intent


def test_webhook_verification_handshake(client):
    ok = client.get("/webhooks/whatsapp", params={
        "hub.mode": "subscribe", "hub.verify_token": "test-verify", "hub.challenge": "42"})
    assert ok.status_code == 200 and ok.text == "42"
    bad = client.get("/webhooks/whatsapp", params={
        "hub.mode": "subscribe", "hub.verify_token": "nope", "hub.challenge": "42"})
    assert bad.status_code == 403


def test_rejects_bad_signature(client, world):
    assert post(client, wa_payload("m1", world["owner"]["phone"], "ఖాళీ"), secret=b"wrong").status_code == 401


def test_vacancy_in_telugu_then_confirm(db, client, world, girls_pg):
    phone = world["owner"]["phone"]
    assert post(client, wa_payload("m1", phone, "ఖాళీ")).json() == {"handled": 1}
    reply = outbox(db)[-1]
    assert "Sri Sai Ladies Hostel: 5 బెడ్లు ఖాళీగా ఉన్నాయి." in reply
    assert "గది 102: 3 ఖాళీ (3 షేరింగ్, ₹7,500)" in reply

    post(client, wa_payload("m2", phone, "అవును"))
    assert "నిర్ధారించబడ్డాయి" in outbox(db)[-1]
    v = client.get(f"/v1/properties/{girls_pg['property']['id']}/vacancy", headers=world["owner"]["h"]).json()
    assert v["is_fresh"] is True


def test_duplicate_webhook_is_processed_once(db, client, world, girls_pg):
    payload = wa_payload("same-id", world["owner"]["phone"], "vacancy")
    post(client, payload)
    assert post(client, payload).json() == {"handled": 0}
    assert len(outbox(db)) == 1


def test_dues_and_role_checks(db, client, world, girls_pg):
    h = world["owner"]["h"]
    client.post("/v1/stays/move-in", headers=h, json={
        "bed_id": girls_pg["r101"]["beds"][1]["id"], "resident": resident(), "move_in_date": "2026-11-01"})
    client.post("/v1/billing/run", headers=h, json={"period": "2026-11"})

    post(client, wa_payload("d1", world["warden"]["phone"], "బకాయి"))
    assert outbox(db)[-1] == "బకాయిలు:\nగది 101B – Priya: ₹9,000"

    post(client, wa_payload("d2", world["staff"]["phone"], "dues"))
    assert "యజమాని లేదా వార్డెన్" in outbox(db)[-1]

    post(client, wa_payload("d3", "+919000981111", "hi"))
    assert "not registered" in outbox(db)[-1]


def test_english_operator_gets_english(db, client, world):
    post(client, wa_payload("e1", world["other_owner"]["phone"], "help"))
    assert outbox(db)[-1].startswith("Send:")


def test_outbox_drain_marks_sent(db, client, world, girls_pg):
    post(client, wa_payload("o1", world["owner"]["phone"], "vacancy"))
    import psycopg
    from psycopg.rows import dict_row

    from tests.conftest import TEST_DSN
    with psycopg.connect(TEST_DSN, row_factory=dict_row) as c:
        adapters = {"whatsapp": LogAdapter(Settings(app_env="test"))}
        assert drain(c, adapters) == 1
        assert drain(c, adapters) == 0


def test_bot_reply_ignores_quiet_hours(db, client, world, girls_pg):
    """A reply to the owner's own message goes out at once, even at 11 PM with quiet hours on."""
    db.execute("UPDATE users SET quiet_hours_enabled = true, quiet_hours_start = '00:00', quiet_hours_end = '23:59'")
    post(client, wa_payload("q1", world["owner"]["phone"], "help"))
    assert db.execute("SELECT not_before <= now() FROM notifications_outbox ORDER BY id DESC LIMIT 1").fetchone()[0]


def test_an_unverified_typed_mobile_gets_nothing(db, client, world, girls_pg):
    """ADR 0036: a mobile typed at sign-up proves nothing, so the bot answers only a verified number."""
    from tests.conftest import make_user

    copy = make_user(db, "+919000981234", "Copy", [("owner", world["operator_id"])], email=False,
                     phone_verified=False)
    post(client, wa_payload("u1", copy["phone"], "vacancy"))
    assert "not registered" in outbox(db)[-1]
