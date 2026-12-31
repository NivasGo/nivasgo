"""Enqueue and deliver notifications (docs/adr/0015).

    notify(conn, event_key="auth.otp", channels=["sms_dlt", "whatsapp"], language="te",
           variables={"code": "123456"}, to_phone="+919000443210")

- Writes to notifications_outbox in the caller's transaction (nothing is sent if it rolls back).
- Every channel in the chain must have an ACTIVE template for (event, channel, language), and the
  variables must match the template exactly; otherwise TemplateMissing/TemplateVariablesMismatch is
  raised and nothing is queued. There is no free-text path: SMS only ever sends DLT templates.
- The first channel is queued; the rest are fallbacks, tried in order if it finally fails.
- Non-urgent messages respect user preferences and quiet hours (IST); 'security' cannot be muted.
- The worker (jobs/send_outbox.py) calls drain(). Variables of `sensitive` templates (OTP codes)
  are scrubbed from the outbox once a message is sent or has finally failed.
"""
import hashlib
import logging
import re
from collections.abc import Mapping, Sequence
from datetime import datetime, time, timedelta
from typing import Any
from zoneinfo import ZoneInfo

import psycopg
from psycopg.types.json import Jsonb

from app import datefmt
from app.notifications.adapters import Adapter, OutgoingMessage, PushTokenGone, mask_address
from app.notifications.catalog import DEADLINE_EVENTS
from app.notifications.email_layout import email_text
from app.notifications.quick_reply import email_actions

log = logging.getLogger(__name__)

# Outbox channel -> the Integrations page's service (app/routers/admin.py) and the setting naming its adapter.
CHANNEL_SERVICE = {"sms_dlt": ("sms", "sms_adapter"), "whatsapp": ("whatsapp", "whatsapp_adapter"),
                   "email_ses": ("email", "email_adapter"), "push_expo": ("push", "push_adapter")}
_EMAIL = re.compile(r"[^\s@<>\"',;:]+@[^\s@<>\"',;:]+")
_NUMBER = re.compile(r"\+?\d[\d\s-]{6,}\d|\b\d{4,8}\b")  # phone numbers, and codes a provider might echo


def failure_code(exc: BaseException) -> str:
    """A provider's own error code when it gives one (SES: MessageRejected, AccountSendingPausedException), else
    the HTTP status or the exception's name. Codes only: never the message, which may echo the address."""
    error = getattr(exc, "response", None)
    if isinstance(error, dict) and isinstance(error.get("Error"), dict) and error["Error"].get("Code"):
        return str(error["Error"]["Code"])[:40]
    from app.integrations import health
    return health.code_for(exc)


def _stored_error(exc: BaseException) -> str:
    """outbox.last_error: type, code and the message with any email address or phone number masked (SES's
    'not verified' message names the address)."""
    text = _NUMBER.sub("<number>", _EMAIL.sub("<email>", str(exc)))[:240]
    return f"{type(exc).__name__}: {failure_code(exc)}: {text}"


def _record_delivery(channel: str, ok: bool, code: str | None = None) -> None:
    """One integration event per final failure (and sampled successes), so the Integrations page's
    "Failures (24 h)" counts the same messages as its "failed"."""
    from app.config import settings
    from app.integrations import health
    service, setting = CHANNEL_SERVICE.get(channel, (channel, ""))
    health.record(service, str(getattr(settings, setting, "") or channel), ok, code)
IST = ZoneInfo("Asia/Kolkata")
CHANNELS = ("whatsapp", "sms_dlt", "email_ses", "push_expo")
SCRUBBED = "[scrubbed]"


class TemplateMissing(RuntimeError):
    """No active template for (event, channel, language). Register it in app/notifications/catalog.py."""


class TemplateVariablesMismatch(RuntimeError):
    pass


def email_hash(address: str) -> str:
    return hashlib.sha256(address.strip().lower().encode()).hexdigest()


def render(body: str, variables: Mapping[str, Any]) -> str:
    out = body
    for k, v in variables.items():
        out = out.replace("{" + k + "}", str(v))
    return out


def _template(conn: psycopg.Connection, event_key: str, channel: str, language: str) -> dict:
    row = conn.execute(
        """SELECT * FROM notification_templates
           WHERE event_key = %s AND channel = %s AND language = %s AND active""",
        (event_key, channel, language)).fetchone()
    if not row:
        raise TemplateMissing(f"No active template for {event_key}/{channel}/{language}")
    return row


# A web link some channels of one message carry and others leave out (an owner's request: the SMS and the push have
# it, the registered WhatsApp text does not). Any other extra variable is still a mismatch.
OPTIONAL_EXTRAS = frozenset({"link"})


def _check_variables(t: dict, variables: Mapping[str, Any]) -> None:
    expected = set(t["variables"])
    if not expected <= set(variables) or set(variables) - expected - OPTIONAL_EXTRAS:
        raise TemplateVariablesMismatch(
            f"{t['event_key']}/{t['channel']}/{t['language']} expects {sorted(t['variables'])}, "
            f"got {sorted(variables)}")


def quiet_hours_end(now: datetime, start: time, end: time) -> datetime | None:
    """If `now` falls inside quiet hours [start, end) in IST, return when they end; else None."""
    local = now.astimezone(IST)
    t = local.time()
    inside = (start <= t or t < end) if start > end else (start <= t < end)
    if not inside:
        return None
    end_day = local.date() if t < end else local.date() + timedelta(days=1)
    return datetime.combine(end_day, end, tzinfo=IST)


def notify(conn: psycopg.Connection, *, event_key: str, channels: Sequence[str], language: str,
           variables: Mapping[str, Any], to_phone: str | None = None, to_email: str | None = None,
           user_id: Any = None, dedupe_key: str | None = None, now: datetime | None = None,
           not_before: datetime | None = None) -> list[int]:
    """Queue a message. Returns outbox ids (empty if every channel was muted by the user). `not_before` holds it
    back until then (an owner's Accept waits out its Undo window, so an undone accept never reaches the tenant)."""
    if not channels:
        raise ValueError("at least one channel")
    # All channels must have a template. A Hindi reader whose message lacks a Hindi row on any channel (SMS and
    # WhatsApp need provider registration) gets the whole message in English, so the chain stays in one language.
    try:
        templates = [_template(conn, event_key, ch, language) for ch in channels]
    except TemplateMissing:
        if language != "hi":
            raise
        language = "en"
        templates = [_template(conn, event_key, ch, language) for ch in channels]
    # Dates go in as dates and come out in the reader's language (app/datefmt.py): never English names in Telugu.
    variables = {k: datefmt.localize(v, language) for k, v in variables.items()}
    for t in templates:
        _check_variables(t, variables)

    user = None
    if user_id is not None:
        user = conn.execute(
            "SELECT id, quiet_hours_enabled, quiet_hours_start, quiet_hours_end FROM users WHERE id = %s",
            (user_id,)).fetchone()

    # Drop channels the user muted (never for 'security').
    chain = []
    for t in templates:
        if user and t["category"] != "security":
            pref = conn.execute(
                """SELECT enabled FROM notification_preferences
                   WHERE user_id = %s AND category = %s AND channel = %s""",
                (user_id, t["category"], t["channel"])).fetchone()
            if pref and not pref["enabled"]:
                continue
        chain.append(t)
    if not chain:
        log.info("notify %s: all channels muted by user preferences", event_key)
        return []

    first = chain[0]
    now = now or datetime.now(IST)
    earliest = not_before
    not_before = max(now, earliest) if earliest else now
    # Deadline messages skip quiet hours: a reply or payment clock is already running (catalog.DEADLINE_EVENTS).
    if first["priority"] == "normal" and event_key not in DEADLINE_EVENTS and user and user["quiet_hours_enabled"]:
        not_before = quiet_hours_end(not_before, user["quiet_hours_start"], user["quiet_hours_end"]) or not_before

    ids = []
    for address in _addresses(conn, first["channel"], to_phone, to_email, user_id):
        # A push goes to every live phone of the account, each once: one dedupe key per phone (a hash, never
        # the token). One shared key dropped every phone but the first (v8 re-test, 2026-12-31).
        key = _per_phone(dedupe_key, address) if first["channel"] == "push_expo" else dedupe_key
        status = "pending"
        if first["channel"] == "email_ses" and conn.execute(
                "SELECT 1 FROM email_suppressions WHERE address_hash = %s", (email_hash(address),)).fetchone():
            status = "suppressed"
        row = conn.execute(
            """INSERT INTO notifications_outbox (event_key, channel, language, template_id, recipient_user_id,
                   to_address, variables, priority, status, not_before, max_attempts, fallback_channels,
                   dedupe_key)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s, %s::notification_channel[], %s)
               ON CONFLICT (dedupe_key) DO NOTHING RETURNING id""",
            (event_key, first["channel"], language, first["id"], user_id, address, Jsonb(dict(variables)),
             first["priority"], status, not_before, 2 if first["priority"] == "urgent" else 5,
             [t["channel"] for t in chain[1:]], key)).fetchone()
        if row:
            ids.append(row["id"])
    return ids


def _per_phone(dedupe_key: str | None, token: str) -> str | None:
    return f"{dedupe_key}:{hashlib.sha256(token.encode()).hexdigest()[:16]}" if dedupe_key else None


def _addresses(conn, channel: str, to_phone, to_email, user_id) -> list[str]:
    if channel in ("sms_dlt", "whatsapp"):
        if not to_phone:
            raise ValueError(f"{channel} needs to_phone")
        return [to_phone]
    if channel == "email_ses":
        if not to_email:
            raise ValueError("email_ses needs to_email")
        return [to_email]
    if channel == "push_expo":
        # Only phones whose session is still live (docs/adr/0024).
        rows = conn.execute("SELECT token FROM live_push_tokens WHERE user_id = %s", (user_id,)).fetchall()
        return [r["token"] for r in rows]
    raise ValueError(channel)


NO_NAME_EVENTS = frozenset({"account.verify_email"})


def _first_name(conn: psycopg.Connection, user_id) -> str | None:
    """The greeting's name: the account's first name (an email to a guest or an address with no account: none)."""
    if user_id is None:
        return None
    row = conn.execute("SELECT split_part(btrim(name), ' ', 1) AS first FROM users WHERE id = %s",
                       (user_id,)).fetchone()
    return row["first"] if row and row["first"] else None


def _owner_keys(conn: psycopg.Connection, user_id) -> tuple[str, ...]:
    """The verified phone and email of a push's account: only the QA allowlist reads them (AllowlistAdapter)."""
    if user_id is None:
        return ()
    row = conn.execute("""SELECT CASE WHEN phone_verified_at IS NOT NULL THEN phone END AS phone,
                                 CASE WHEN email_verified_at IS NOT NULL THEN email END AS email
                          FROM users WHERE id = %s""", (user_id,)).fetchone()
    return tuple(v for v in (row["phone"], row["email"]) if v) if row else ()


def drain(conn: psycopg.Connection, adapters: Mapping[str, Adapter], batch: int = 50) -> int:
    """Deliver due messages. SKIP LOCKED lets several workers run in parallel. Returns sent count."""
    rows = conn.execute(
        """SELECT o.*, o.channel::text AS channel, o.fallback_channels::text[] AS fallback_channels,
                  t.body, t.subject, t.variables AS template_variables, t.provider_template_id, t.kind, t.sensitive
           FROM notifications_outbox o JOIN notification_templates t ON t.id = o.template_id
           WHERE o.status = 'pending' AND o.not_before <= now()
           ORDER BY (o.priority = 'urgent') DESC, o.id
           LIMIT %s FOR UPDATE OF o SKIP LOCKED""", (batch,)).fetchall()
    sent = 0
    for r in rows:
        # Variables starting with "_" are WhatsApp quick-reply payloads, never visible text.
        values = [str(r["variables"].get(v, "")) for v in r["template_variables"] if not v.startswith("_")]
        buttons = [str(r["variables"].get(v, "")) for v in r["template_variables"] if v.startswith("_")]
        if r["channel"] == "email_ses":  # greeting, short lines, our link as the one button (email_layout)
            # A verify link goes to an address not yet proven: no name from the account in it.
            name = None if r["event_key"] in NO_NAME_EVENTS else _first_name(conn, r["recipient_user_id"])
            text = email_text(r["body"], r["variables"], r["language"], r["event_key"], name)
        else:
            text = render(r["body"], r["variables"])
        msg = OutgoingMessage(
            channel=r["channel"], to=r["to_address"], language=r["language"], event_key=r["event_key"],
            provider_template_id=r["provider_template_id"], kind=r["kind"],
            subject=render(r["subject"], r["variables"]) if r["subject"] else None,
            text=text, values=values, variables=dict(r["variables"]),
            sensitive=r["sensitive"], buttons=buttons,
            actions=email_actions(r["language"], buttons) if r["channel"] == "email_ses" and buttons else [],
            owner_keys=_owner_keys(conn, r["recipient_user_id"]) if r["channel"] == "push_expo" else ())
        try:
            provider_id = adapters[r["channel"]].send(msg)
        except PushTokenGone:  # the app was removed from that phone: forget the token, no retry
            conn.execute("UPDATE push_tokens SET revoked_at = now() WHERE token = %s AND revoked_at IS NULL",
                         (r["to_address"],))
            conn.execute("""UPDATE notifications_outbox SET status = 'failed', attempts = attempts + 1,
                                last_error = 'DeviceNotRegistered', variables = %s WHERE id = %s""",
                         (Jsonb(_scrub(r)), r["id"]))
            _record_delivery(r["channel"], False, "DeviceNotRegistered")
            continue
        except Exception as exc:  # noqa: BLE001 — record, back off, maybe fall back
            attempts = r["attempts"] + 1
            error = _stored_error(exc)
            if attempts >= r["max_attempts"]:
                log.warning("notify #%s %s/%s to %s failed finally: %s", r["id"], r["event_key"], r["channel"],
                            mask_address(r["to_address"]), failure_code(exc))
                _record_delivery(r["channel"], False, failure_code(exc))
                _fallback(conn, r)
                conn.execute("""UPDATE notifications_outbox SET status = 'failed', attempts = %s, last_error = %s,
                                    variables = %s WHERE id = %s""",
                             (attempts, error, Jsonb(_scrub(r)), r["id"]))
            else:
                delay = 2 if r["priority"] == "urgent" else 30 * 2 ** attempts
                conn.execute("""UPDATE notifications_outbox SET attempts = %s, last_error = %s,
                                    not_before = now() + make_interval(secs => %s) WHERE id = %s""",
                             (attempts, error, delay, r["id"]))
            continue
        conn.execute("""UPDATE notifications_outbox SET status = 'sent', sent_at = now(), attempts = attempts + 1,
                            provider_message_id = %s, last_error = NULL, variables = %s WHERE id = %s""",
                     (provider_id, Jsonb(_scrub(r)), r["id"]))
        if not str(provider_id).startswith("allowlist-skipped-"):  # QA: only real deliveries count as health
            _record_delivery(r["channel"], True)
        sent += 1
    return sent


def _scrub(r: dict) -> dict:
    return {k: SCRUBBED for k in r["variables"]} if r["sensitive"] else r["variables"]


def _fallback_address(conn: psycopg.Connection, r: dict, channel: str) -> str | None:
    """Address for the next channel: the recipient's phone for SMS/WhatsApp, their email for email.
    Without a recipient user, a phone address carries over between phone channels only."""
    user = None
    if r["recipient_user_id"]:
        user = conn.execute("SELECT phone, email FROM users WHERE id = %s", (r["recipient_user_id"],)).fetchone()
    if channel in ("sms_dlt", "whatsapp"):
        if user:
            return user["phone"]
        return r["to_address"] if r["channel"] in ("sms_dlt", "whatsapp") else None
    if channel == "email_ses":
        return user["email"] if user else None
    return None


def _fallback(conn: psycopg.Connection, r: dict) -> None:
    """Hand the message to the next channel in its chain. A message is never silently lost: when no
    channel is left, it is recorded as undeliverable (admin Integrations page) and logged."""
    chain = list(r["fallback_channels"] or [])
    while chain:
        nxt, chain = chain[0], chain[1:]
        address = _fallback_address(conn, r, nxt)
        if not address:
            continue
        t = _template(conn, r["event_key"], nxt, r["language"])
        conn.execute(
            """INSERT INTO notifications_outbox (event_key, channel, language, template_id, recipient_user_id,
                   to_address, variables, priority, max_attempts, fallback_channels, fallback_of)
               VALUES (%s, %s, %s, %s, %s, %s, %s, %s, %s, %s::notification_channel[], %s)""",
            (r["event_key"], nxt, r["language"], t["id"], r["recipient_user_id"], address,
             Jsonb(r["variables"]), r["priority"], r["max_attempts"], chain, r["id"]))
        return
    from app.integrations import health
    health.record("notifications", "undeliverable", False, r["event_key"].replace(".", "_")[:40])
    log.error("notify #%s %s: every channel failed; message undeliverable", r["id"], r["event_key"])
