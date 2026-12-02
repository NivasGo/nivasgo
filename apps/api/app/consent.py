"""Resident consent at move-in, confirmed by a code sent to the resident's own phone.

The warden starts it; the resident receives the privacy notice summary and a 6-digit code by SMS
(WhatsApp fallback) and tells the code to the warden, which shows they received the notice on
their own number. The code is HMAC-hashed, expires in 15 minutes, allows 5 wrong attempts, and a
verified challenge can be used by exactly one move-in within 30 minutes.
"""
import hashlib
import hmac
import secrets
from datetime import datetime, timedelta
from uuid import UUID

import psycopg

from app.config import settings
from app.errors import ApiError
from app.notifications import notify
from app.security import ratelimit

TTL = timedelta(minutes=15)
USE_WITHIN = timedelta(minutes=30)


def _hash(challenge_id: UUID, code: str) -> str:
    return hmac.new(settings.app_secret.encode(), f"consent:{challenge_id}:{code}".encode(),
                    hashlib.sha256).hexdigest()


def start(conn: psycopg.Connection, *, operator_id: UUID, property_id: UUID, property_name: str, phone: str,
          language: str, actor_id: UUID) -> UUID:
    ratelimit.hit(conn, "consent_phone", phone, (3, 15 * 60))
    ratelimit.hit(conn, "consent_operator", str(operator_id), (60, 3600))
    code = f"{secrets.randbelow(10 ** 6):06d}"
    cid = conn.execute(
        """INSERT INTO consent_challenges (operator_id, property_id, phone, code_hash, notice_version, language,
                                           expires_at, created_by)
           VALUES (%s, %s, %s, 'pending', %s, %s, now() + %s, %s) RETURNING id""",
        (operator_id, property_id, phone, settings.privacy_notice_version, language, TTL, actor_id)).fetchone()["id"]
    conn.execute("UPDATE consent_challenges SET code_hash = %s WHERE id = %s", (_hash(cid, code), cid))
    notify(conn, event_key="resident.consent_code", channels=["sms_dlt", "whatsapp"], language=language,
           variables={"code": code, "property": property_name}, to_phone=phone)
    return cid


def verify(conn: psycopg.Connection, challenge_id: UUID, operator_ids: frozenset[UUID], code: str) -> dict:
    row = conn.execute("SELECT * FROM consent_challenges WHERE id = %s FOR UPDATE", (challenge_id,)).fetchone()
    if not row or row["operator_id"] not in operator_ids:
        raise ApiError(404, "consent_not_found")
    if row["verified_at"]:
        return row
    if row["expires_at"] < datetime.now(row["expires_at"].tzinfo) or row["attempts"] >= 5:
        raise ApiError(422, "otp_invalid")
    if not hmac.compare_digest(row["code_hash"], _hash(challenge_id, code.strip())):
        conn.execute("UPDATE consent_challenges SET attempts = attempts + 1 WHERE id = %s", (challenge_id,))
        conn.commit()  # count the failed attempt even though the request fails
        raise ApiError(422, "otp_invalid")
    return conn.execute("UPDATE consent_challenges SET verified_at = now() WHERE id = %s RETURNING *",
                        (challenge_id,)).fetchone()


def use(conn: psycopg.Connection, challenge_id: UUID | None, *, operator_id: UUID, phone: str) -> dict:
    """The verified challenge for this move-in; marks it used. Raises consent_required otherwise."""
    if challenge_id is None:
        raise ApiError(422, "consent_required")
    row = conn.execute("SELECT * FROM consent_challenges WHERE id = %s FOR UPDATE", (challenge_id,)).fetchone()
    ok = (row and row["operator_id"] == operator_id and row["phone"] == phone and row["verified_at"]
          and row["used_at"] is None and row["verified_at"] > datetime.now(row["verified_at"].tzinfo) - USE_WITHIN)
    if not ok:
        raise ApiError(422, "consent_required")
    conn.execute("UPDATE consent_challenges SET used_at = now() WHERE id = %s", (challenge_id,))
    return row
