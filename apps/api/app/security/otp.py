"""Phone OTP: 6 digits, 5-minute expiry, at most 5 wrong attempts per code, rate limited per phone
and per IP. Only an HMAC of the code is stored; a new request supersedes older codes."""
import hashlib
import hmac
import secrets
from uuid import UUID

import psycopg

from app.config import settings
from app.errors import ApiError
from app.notifications import notify
from app.security import ratelimit


def _code_hash(challenge_id: UUID, code: str) -> str:
    return hmac.new(settings.app_secret.encode(), f"otp:{challenge_id}:{code}".encode(), hashlib.sha256).hexdigest()


def request_otp(conn: psycopg.Connection, phone: str, ip: str, language: str) -> None:
    """Same behaviour whether or not the phone has an account (no enumeration)."""
    ratelimit.hit(conn, "otp_request_ip", ip, settings.otp_request_per_ip)
    ratelimit.hit(conn, "otp_request_phone", phone, settings.otp_request_per_phone)
    ratelimit.hit(conn, "otp_request_phone_daily", phone, settings.otp_request_per_phone_daily)

    user = conn.execute("SELECT id, language FROM users WHERE phone = %s AND active", (phone,)).fetchone()
    lang = user["language"] if user else language

    conn.execute("UPDATE otp_challenges SET consumed_at = now() WHERE phone = %s AND consumed_at IS NULL",
                 (phone,))
    code = f"{secrets.randbelow(10 ** settings.otp_length):0{settings.otp_length}d}"
    challenge = conn.execute(
        """INSERT INTO otp_challenges (phone, code_hash, expires_at)
           VALUES (%s, 'pending', now() + make_interval(secs => %s)) RETURNING id""",
        (phone, settings.otp_ttl_seconds)).fetchone()
    conn.execute("UPDATE otp_challenges SET code_hash = %s WHERE id = %s",
                 (_code_hash(challenge["id"], code), challenge["id"]))
    notify(conn, event_key="auth.otp", channels=["sms_dlt", "whatsapp"], language=lang,
           variables={"code": code}, to_phone=phone, user_id=user["id"] if user else None)


def verify_otp(conn: psycopg.Connection, phone: str, code: str, ip: str, *, consume: bool = True) -> UUID:
    """Check the latest live code for `phone`. Wrong codes count as attempts (committed even though
    the request fails). Returns the challenge id. With consume=False the code stays usable (used
    when the caller must first collect terms acceptance)."""
    ratelimit.hit(conn, "otp_verify_ip", ip, settings.otp_verify_per_ip)
    row = conn.execute(
        """SELECT id, code_hash, attempts FROM otp_challenges
           WHERE phone = %s AND consumed_at IS NULL AND expires_at > now()
           ORDER BY created_at DESC LIMIT 1 FOR UPDATE""", (phone,)).fetchone()
    if not row:
        conn.commit()  # keep the rate-limit event
        raise ApiError(401, "otp_invalid")
    if not hmac.compare_digest(row["code_hash"], _code_hash(row["id"], code)):
        attempts = row["attempts"] + 1
        locked = attempts >= settings.otp_max_attempts
        conn.execute("""UPDATE otp_challenges SET attempts = %s,
                            consumed_at = CASE WHEN %s THEN now() ELSE consumed_at END WHERE id = %s""",
                     (attempts, locked, row["id"]))
        conn.commit()
        raise ApiError(401, "otp_attempts_exceeded" if locked else "otp_invalid")
    if consume:
        conn.execute("UPDATE otp_challenges SET consumed_at = now() WHERE id = %s", (row["id"],))
    return row["id"]
