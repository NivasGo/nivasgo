"""Resident consent at move-in (privacy notice, DPDP Act). A move-in never waits for it (migration 084):

- otp: a code sent to the resident's own phone, only while SMS is on (MOBILE_LOGIN_ENABLED);
- paper: the owner ticks "Consent given on paper" and uploads a photo of the signed form (upload purpose
  consent_form, private, read only through GET /v1/files/{id});
- invite_link: the resident agrees to the notice on their invite link (app/routers/invites.py);
- pending: none of these yet; the owner sees it on the resident and the invite link asks for it.

The code path: the warden starts it; the resident receives the privacy notice summary and a 6-digit code by SMS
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

from app.auth import audit
from app.config import settings
from app.errors import ApiError
from app.notifications import notify
from app.security import otp, ratelimit

TTL = timedelta(minutes=15)
USE_WITHIN = timedelta(minutes=30)


def _hash(challenge_id: UUID, code: str) -> str:
    return hmac.new(settings.app_secret.encode(), f"consent:{challenge_id}:{code}".encode(),
                    hashlib.sha256).hexdigest()


def start(conn: psycopg.Connection, *, operator_id: UUID, property_id: UUID, property_name: str, phone: str,
          language: str, actor_id: UUID) -> UUID:
    otp.require_mobile_login()  # 403 mobile_login_off: no SMS until DLT approval; paper or the invite link instead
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


def record(conn: psycopg.Connection, resident_id: UUID, *, method: str, actor_id: UUID, language: str,
           upload_id: UUID | None = None, stay_id: UUID | None = None) -> dict:
    """Consent given after move-in (paper or invite_link) on a resident whose consent is pending: the current
    notice version, the language it was shown in (en/te/hi) and now. The database checks the shape (migrations 084,
    087). 409 consent_already_given otherwise."""
    row = conn.execute(
        """UPDATE residents SET consent_method = %s, consent_version = %s, consent_at = now(),
                                consent_upload_id = %s, consent_language = %s
           WHERE id = %s AND consent_method = 'pending' AND anonymized_at IS NULL
           RETURNING id, consent_method, consent_version, consent_at, consent_language""",
        (method, settings.privacy_notice_version, upload_id, language, resident_id)).fetchone()
    if row is None:
        raise ApiError(409, "consent_already_given")
    if upload_id is not None:  # the signed form belongs to this resident from now on
        conn.execute("UPDATE uploads SET resident_id = %s WHERE id = %s", (resident_id, upload_id))
    audited(conn, actor_id, resident_id, method, language, stay_id=stay_id, upload_id=upload_id)
    return row


def audited(conn: psycopg.Connection, actor_id: UUID, resident_id: UUID, method: str, language: str, *,
            stay_id: UUID | None = None, upload_id: UUID | None = None, version: str | None = None) -> None:
    """One audit row per consent recorded, whichever way (ids only, never personal data): method, notice version
    and the language the notice was shown in."""
    detail = {"method": method, "notice_version": version or settings.privacy_notice_version, "language": language}
    if stay_id is not None:
        detail["stay_id"] = str(stay_id)
    if upload_id is not None:
        detail["upload_id"] = str(upload_id)
    audit(conn, actor_id, "consent.record", "resident", str(resident_id), detail)
