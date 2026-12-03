"""Known devices and the "New device logged in" notice for owners and wardens (docs/adr/0026).

A device is a random id the client keeps: the web and admin BFF in a long-lived httpOnly cookie, the mobile
app in its secure store. It is sent as X-Device-Id when logging in. Only an HMAC of (user, id) is stored.

A login is from a new device when that hash was not seen for this account in the last KNOWN_DEVICE_DAYS
(90) days, or when no device id was sent. Owners and wardens are then told by SMS (WhatsApp fallback),
verified email and push. An account's very first recorded login sends nothing (there is nothing to compare
with), so sign-up and the first login after this feature shipped are quiet.
"""
import re
from uuid import UUID

import psycopg

from app.auth import audit
from app.config import settings
from app.security.events import keyed_hash, security_event

DEVICE_ID = re.compile(r"^[A-Za-z0-9_-]{16,64}$")
NOTICE_ROLES = ("owner", "warden")


def note_login(conn: psycopg.Connection, user_id: UUID, device_id: str | None, client: str,
               session_id: UUID) -> bool:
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
        from app.requests import send_to_user  # app.requests imports the notification service

        send_to_user(conn, user_id, "account.new_device", {}, dedupe=f"account.new_device:{session_id}")
    return True
