"""WhatsApp Cloud API webhook. Owners and wardens run their hostel by chatting.
Guarantees: signature-verified, idempotent per message id, replies go through the outbox."""
import hashlib
import hmac
import json

import psycopg
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import PlainTextResponse
from pydantic import BaseModel
from starlette.concurrency import run_in_threadpool

from app import requests
from app.auth import audit
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.notifications import notify
from app.whatsapp.parser import parse_intent
from app.whatsapp.replies import UNREGISTERED, fmt_rent, t

router = APIRouter(prefix="/webhooks/whatsapp", tags=["webhooks"])


class WebhookAck(BaseModel):
    handled: int


@router.get(
    "",
    response_class=PlainTextResponse,
    responses={200: {"description": "Echoes hub.challenge", "content": {"text/plain": {"schema": {"type": "string"}}}}},
)
def whatsapp_verify_webhook(mode: str = Query(alias="hub.mode"), token: str = Query(alias="hub.verify_token"),
                            challenge: str = Query(alias="hub.challenge")):
    if mode == "subscribe" and hmac.compare_digest(token, settings.wa_verify_token):
        return challenge
    raise ApiError(403, "webhook_verification_failed")


def signature_ok(raw: bytes, header: str | None) -> bool:
    if not header or not header.startswith("sha256="):
        return False
    expected = hmac.new(settings.wa_app_secret.encode(), raw, hashlib.sha256).hexdigest()
    return hmac.compare_digest(expected, header.removeprefix("sha256="))


def iter_text_messages(payload: dict):
    """(message id, sender phone, text, button payload). Button taps: template quick replies arrive
    as type "button" (button.payload), interactive replies as interactive.button_reply.id."""
    for entry in payload.get("entry", []):
        for change in entry.get("changes", []):
            for msg in change.get("value", {}).get("messages", []) or []:
                if not msg.get("from"):
                    continue
                phone = "+" + msg["from"].lstrip("+")
                if msg.get("type") == "text":
                    yield msg["id"], phone, msg["text"]["body"], None
                elif msg.get("type") == "button":
                    b = msg.get("button") or {}
                    yield msg["id"], phone, b.get("text", ""), b.get("payload")
                elif msg.get("type") == "interactive":
                    r = (msg.get("interactive") or {}).get("button_reply") or {}
                    yield msg["id"], phone, r.get("title", ""), r.get("id")


@router.post("", response_model=WebhookAck)
async def whatsapp_receive_webhook(request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    raw = await request.body()
    if not signature_ok(raw, request.headers.get("X-Hub-Signature-256")):
        raise ApiError(401, "signature_invalid")
    # psycopg here is synchronous: run DB work in the threadpool, never on the event loop.
    handled = await run_in_threadpool(process_payload, conn, raw)
    return {"handled": handled}  # always 200 after a valid signature, or Meta keeps retrying


def process_payload(conn: psycopg.Connection, raw: bytes) -> int:
    handled = 0
    for msg_id, phone, body, payload in iter_text_messages(json.loads(raw)):
        inserted = conn.execute(
            """INSERT INTO wa_inbox (wa_message_id, from_phone, body) VALUES (%s, %s, %s)
               ON CONFLICT (wa_message_id) DO NOTHING""", (msg_id, phone, body)).rowcount
        if not inserted:
            continue  # WhatsApp retried a webhook we already processed
        parsed = requests.parse_quick_reply(payload) if payload else None
        if parsed:
            handle_quick_reply(conn, msg_id, phone, *parsed)
        else:
            handle_message(conn, msg_id, phone, body)
        handled += 1
    return handled


def reply(conn: psycopg.Connection, phone: str, text: str, lang: str = "en", user_id=None) -> None:
    """Bot replies are WhatsApp 'session' messages (inside the 24h window), via the outbox."""
    notify(conn, event_key="whatsapp.bot_reply", channels=["whatsapp"], language=lang if lang in ("en", "te") else "en",
           variables={"text": text}, to_phone=phone, user_id=user_id)


def handle_message(conn: psycopg.Connection, msg_id: str, phone: str, body: str) -> None:
    # Operator roles only. A person working for several operators gets the first (oldest) grant.
    user = conn.execute(
        """SELECT u.id, g.role::text AS role, g.operator_id, o.language
           FROM users u JOIN role_grants g ON g.user_id = u.id AND g.revoked_at IS NULL
                                           AND g.role IN ('owner', 'warden', 'staff')
           JOIN operators o ON o.id = g.operator_id
           WHERE u.phone = %s AND u.active
           ORDER BY array_position(ARRAY['owner', 'warden', 'staff'], g.role::text), g.granted_at
           LIMIT 1""", (phone,)).fetchone()
    intent = parse_intent(body)
    conn.execute("UPDATE wa_inbox SET intent = %s, user_id = %s, handled = true WHERE wa_message_id = %s",
                 (intent, user["id"] if user else None, msg_id))
    if not user:
        reply(conn, phone, UNREGISTERED)
        return
    lang = user["language"]
    if intent in ("vacancy", "dues", "confirm") and user["role"] not in ("owner", "warden"):
        reply(conn, phone, t(lang, "staff_denied"), lang, user["id"])
        return
    handler = {"vacancy": vacancy_reply, "confirm": confirm_reply, "dues": dues_reply}.get(intent)
    reply(conn, phone, handler(conn, user, lang) if handler else t(lang, "help"), lang, user["id"])


def handle_quick_reply(conn: psycopg.Connection, msg_id: str, phone: str, booking_id, action: str) -> None:
    """Owner/warden tapped Accept or Decline on a booking request. The payload is HMAC-signed and the
    sender must hold an owner/warden grant for that PG's operator; otherwise nothing happens."""
    booking = conn.execute("SELECT b.*, p.operator_id FROM bookings b JOIN properties p ON p.id = b.property_id "
                           "WHERE b.id = %s FOR UPDATE OF b", (booking_id,)).fetchone()
    user = booking and conn.execute(
        """SELECT u.id, u.language FROM users u JOIN role_grants g ON g.user_id = u.id AND g.revoked_at IS NULL
           WHERE u.phone = %s AND u.active AND g.role IN ('owner', 'warden') AND g.operator_id = %s LIMIT 1""",
        (phone, booking["operator_id"])).fetchone()
    conn.execute("UPDATE wa_inbox SET intent = %s, user_id = %s, handled = true WHERE wa_message_id = %s",
                 (f"booking_{action}", user["id"] if user else None, msg_id))
    if not user:
        reply(conn, phone, UNREGISTERED)
        return
    lang = user["language"]
    if booking["status"] != "requested":
        reply(conn, phone, t(lang, "booking_not_open"), lang, user["id"])
        return
    if action == "decline":
        reason = DECLINE_REASON[lang if lang in DECLINE_REASON else "en"]
        requests.decline_booking(conn, user["id"], booking, reason)
        audit(conn, user["id"], "booking.decline", "booking", str(booking_id), {"via": "whatsapp"})
        reply(conn, phone, t(lang, "booking_declined", reason=reason), lang, user["id"])
        return
    try:
        b = requests.accept_booking(conn, user["id"], booking, None)
    except ApiError:
        reply(conn, phone, t(lang, "booking_no_bed"), lang, user["id"])
        return
    audit(conn, user["id"], "booking.accept", "booking", str(booking_id), {"via": "whatsapp"})
    bed = conn.execute("SELECT room_label, bed_label FROM bed_availability WHERE bed_id = %s",
                       (b["bed_id"],)).fetchone()
    reply(conn, phone, t(lang, "booking_accepted", room=bed["room_label"], bed=bed["bed_label"],
                         hours=settings.booking_hold_hours), lang, user["id"])


DECLINE_REASON = {"en": "The bed is not available for these dates", "te": "ఈ తేదీలకు బెడ్ అందుబాటులో లేదు"}


def vacancy_reply(conn, user, lang: str) -> str:
    props = conn.execute("SELECT id, name FROM properties WHERE operator_id = %s ORDER BY name",
                         (user["operator_id"],)).fetchall()
    parts = []
    for p in props:
        rooms = conn.execute(
            """SELECT room_label, sharing, monthly_rent_paise, count(*) AS available
               FROM bed_status WHERE property_id = %s AND status = 'vacant'
               GROUP BY room_label, sharing, monthly_rent_paise ORDER BY room_label""",
            (p["id"],)).fetchall()
        total = sum(r["available"] for r in rooms)
        if not total:
            parts.append(t(lang, "vacancy_none", name=p["name"]))
            continue
        lines = [t(lang, "vacancy_header", name=p["name"], n=total)]
        lines += [t(lang, "vacancy_room", room=r["room_label"], n=r["available"], sharing=r["sharing"],
                    rent=fmt_rent(r["monthly_rent_paise"])) for r in rooms]
        parts.append("\n".join(lines))
    return "\n\n".join(parts + [t(lang, "vacancy_ask")])


def confirm_reply(conn, user, lang: str) -> str:
    count = conn.execute(
        """INSERT INTO vacancy_confirmations (property_id, via, confirmed_by)
           SELECT id, 'whatsapp', %s FROM properties WHERE operator_id = %s""",
        (user["id"], user["operator_id"])).rowcount
    return t(lang, "confirmed", count=count)


def dues_reply(conn, user, lang: str) -> str:
    rows = conn.execute(
        """SELECT r.label AS room, b.label AS bed, split_part(res.full_name, ' ', 1) AS name,
                  sb.rent_outstanding_paise AS amount
           FROM stay_balances sb JOIN stays s ON s.id = sb.stay_id
           JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id JOIN residents res ON res.id = s.resident_id
           WHERE p.operator_id = %s AND s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0
           ORDER BY sb.rent_outstanding_paise DESC LIMIT 30""", (user["operator_id"],)).fetchall()
    if not rows:
        return t(lang, "dues_none")
    return "\n".join([t(lang, "dues_header")] + [
        t(lang, "dues_line", room=r["room"], bed=r["bed"], name=r["name"], amount=fmt_rent(r["amount"]))
        for r in rows])
