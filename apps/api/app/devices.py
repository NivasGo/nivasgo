"""Known devices and the "New device logged in" notice for owners and wardens (docs/adr/0026).

A device is a random id the client keeps: the web and admin BFF in a long-lived httpOnly cookie, the mobile
app in its secure store. It is sent as X-Device-Id when logging in. Only an HMAC of (user, id) is stored.

A login is from a new device when that hash was not seen for this account in the last KNOWN_DEVICE_DAYS
(90) days, or when no device id was sent. Owners and wardens are then told by verified email and push; SMS
(WhatsApp fallback) only when the account has neither (`tell_account`). An account's very first recorded
login sends nothing (there is nothing to compare with), so sign-up and the first login after this feature
shipped are quiet.

The email says which device (browser and system, read from the User-Agent: the web/admin BFF forwards the
browser's as X-Client-User-Agent) and when, in IST, with a "Not you? Reset your password" button. Never the IP
address, and no city: NivasGo has no IP-to-location lookup and adds none (a paid service). A reset ends every
session (accounts.use_password_reset / use_phone_reset).
"""
import re
from collections.abc import Callable
from uuid import UUID

import psycopg

from app import clock
from app.auth import audit
from app.config import settings
from app.security.events import keyed_hash, security_event

DEVICE_ID = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
NOTICE_ROLES = ("owner", "warden")


def note_login(conn: psycopg.Connection, user_id: UUID, device_id: str | None, client: str,
               session_id: UUID, user_agent: str | None = None) -> bool:
    """Record the device and tell owners/wardens about a new one. Returns True if it was new."""
    valid = bool(device_id and DEVICE_ID.match(device_id))
    had_devices = conn.execute("SELECT 1 FROM known_devices WHERE user_id = %s LIMIT 1", (user_id,)).fetchone()
    known = False
    if valid:
        device_hash = keyed_hash(f"{user_id}:{device_id}")
        row = conn.execute(
            """INSERT INTO known_devices (user_id, device_hash, client) VALUES (%s, %s, %s)
               ON CONFLICT (user_id, device_hash) DO UPDATE SET last_seen = now(), client = EXCLUDED.client
               RETURNING (SELECT last_seen FROM known_devices WHERE user_id = %s AND device_hash = %s)
                         > now() - make_interval(days => %s) AS known""",
            (user_id, device_hash, client, user_id, device_hash, settings.known_device_days)).fetchone()
        known = bool(row["known"])
    if known or not had_devices:
        return False
    audit(conn, user_id, "auth.new_device", "auth_session", str(session_id),
          {"client": client, "device_id_sent": valid})
    security_event("new_device_login", user_id=user_id, client=client, device_id_sent=valid)
    if conn.execute("""SELECT 1 FROM role_grants WHERE user_id = %s AND revoked_at IS NULL
                       AND role::text = ANY(%s)""", (user_id, list(NOTICE_ROLES))).fetchone():
        _tell_new_device(conn, user_id, session_id, client, user_agent)
    return True


def _tell_new_device(conn: psycopg.Connection, user_id: UUID, session_id: UUID, client: str,
                     user_agent: str | None) -> None:
    at = clock.now(conn)
    tell_account(conn, user_id, "account.new_device", dedupe=f"account.new_device:{session_id}",
                 email_variables=lambda lang: {"device": describe_device(client, user_agent, lang), "when": at,
                                               "link": f"{settings.web_base_url}/forgot-password"})


# Browser and system names as their makers write them (the same in every language). Order matters: Edge and Opera
# also say "Chrome", Chrome also says "Safari".
_BROWSERS = (("Edg/", "Edge"), ("EdgA/", "Edge"), ("EdgiOS/", "Edge"), ("OPR/", "Opera"),
             ("SamsungBrowser/", "Samsung Internet"), ("Firefox/", "Firefox"), ("FxiOS/", "Firefox"),
             ("CriOS/", "Chrome"), ("Chrome/", "Chrome"), ("Safari/", "Safari"))
_SYSTEMS = (("iPhone", "iPhone"), ("iPad", "iPad"), ("Android", "Android"), ("okhttp", "Android"),
            ("CrOS", "ChromeOS"), ("Windows", "Windows"), ("Macintosh", "Mac"), ("Darwin", "iPhone"),
            ("Linux", "Linux"))


def describe_device(client: str, user_agent: str | None, language: str) -> str:
    """"Chrome on Windows", "NivasGo app on Android": what a person recognises, in their language. Only the browser
    and system names are taken from the User-Agent; anything unknown falls back to "Web browser" / "NivasGo app"."""
    from app.notifications.catalog import DEVICE_WORDS

    words = DEVICE_WORDS.get(language, DEVICE_WORDS["en"])
    ua = (user_agent or "")[:400]
    system = next((name for key, name in _SYSTEMS if key in ua), None)
    if client == "mobile":
        what = words["app"]
    else:
        what = next((name for key, name in _BROWSERS if key in ua), None) or words["browser"]
    return words["on"].format(what=what, system=system) if system else what


def tell_account(conn: psycopg.Connection, user_id: UUID, event_key: str, *, dedupe: str | None = None,
                 email_variables: Callable[[str], dict] | None = None) -> None:
    """A security notice to the account's owner (new device, password set or changed): by verified email and
    by push (2026-12-05: SMS costs money, and a password login should send none). SMS, then WhatsApp, only for
    an account with neither a verified email nor the app. SMS, WhatsApp and push carry no variables; the email
    may (`email_variables`, a function of the reader's language)."""
    from app.notifications import notify  # imported here: the notification service imports app modules

    u = conn.execute("""SELECT phone, CASE WHEN email_verified_at IS NOT NULL THEN email END AS email, language
                        FROM users WHERE id = %s AND active""", (user_id,)).fetchone()
    if not u:
        return
    push = conn.execute("SELECT 1 FROM live_push_tokens WHERE user_id = %s", (user_id,)).fetchone()
    if u["email"]:
        variables = email_variables(u["language"] or "en") if email_variables else {}
        notify(conn, event_key=event_key, channels=["email_ses"], language=u["language"], variables=variables,
               to_email=u["email"], user_id=user_id, dedupe_key=dedupe)
    if push:
        notify(conn, event_key=event_key, channels=["push_expo"], language=u["language"], variables={},
               user_id=user_id, dedupe_key=f"{dedupe}:push" if dedupe else None)
    if not u["email"] and not push:
        notify(conn, event_key=event_key, channels=["sms_dlt", "whatsapp"], language=u["language"],
               variables={}, to_phone=u["phone"], user_id=user_id, dedupe_key=dedupe)
