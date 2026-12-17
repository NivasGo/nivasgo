"""One-time codes for a mobile number or an email address (docs/adr/0013, 0022).

6 digits, 10-minute expiry, at most 5 wrong attempts per code, rate limited per phone, per email and per IP.
Only an HMAC of the code is stored; a new request supersedes older codes for the same identifier and
purpose. Phone codes go by SMS (WhatsApp fallback); email codes by SES. An email code that adds an address
to an account ('contact') also carries a one-time verify link (24 hours; only its hash is stored).

Purposes: 'login' proves control of a mobile (log in, sign up, guest request); 'contact' adds or changes
a phone or email on a signed-in user's account (bound to that user and the session that asked); 'reauth'
goes to the user's own current mobile for "Confirm it's you" (app/security/reauth.py); 'reset' goes to the
user's own mobile for "Forgot password" on the Mobile tab (a new password, every session ends).
Password login (mobile or email + password, app/security/passwords.py) needs no code."""
import hashlib
import hmac
import secrets
from dataclasses import dataclass
from typing import Literal
from uuid import UUID

import psycopg

from app.config import settings
from app.errors import ApiError
from app.notifications import notify
from app.security import ratelimit
from app.security.events import security_event

LINK_TTL_SECONDS = 24 * 3600


@dataclass(frozen=True)
class Identifier:
    kind: Literal["phone", "email"]
    value: str  # E.164 phone, or a lowercased email

    @staticmethod
    def of(phone: str | None, email: str | None) -> "Identifier":
        return Identifier("phone", phone) if phone else Identifier("email", (email or "").strip().lower())


def require_mobile_login(client: str | None = None) -> None:
    """403 mobile_login_off unless SMS sign-in is on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2). The admin console
    never signs in or confirms anything by mobile, whatever the setting."""
    if client == "admin" or not settings.mobile_login_enabled:
        raise ApiError(403, "mobile_login_off")


def _code_hash(challenge_id: UUID, code: str) -> str:
    return hmac.new(settings.app_secret.encode(), f"otp:{challenge_id}:{code}".encode(), hashlib.sha256).hexdigest()


def link_hash(token: str) -> str:
    return hmac.new(settings.app_secret.encode(), f"email-link:{token}".encode(), hashlib.sha256).hexdigest()


def _limit(conn: psycopg.Connection, ident: Identifier, ip: str) -> None:
    ratelimit.hit(conn, "otp_request_ip", ip, settings.otp_request_per_ip)
    bucket = f"otp_request_{ident.kind}"
    ratelimit.hit(conn, bucket, ident.value, settings.otp_request_per_phone)
    ratelimit.hit(conn, f"{bucket}_daily", ident.value, settings.otp_request_per_phone_daily)


Purpose = Literal["login", "contact", "reauth", "reset"]


def request_code(conn: psycopg.Connection, ident: Identifier, ip: str, language: str, *,
                 purpose: Purpose = "login", user_id: UUID | None = None,
                 session_id: UUID | None = None) -> None:
    """Send a code. For 'login' the behaviour is the same whether or not the identifier has an account
    (no enumeration): the message's language is the account's if there is one."""
    if ident.kind == "email" and purpose != "contact":
        raise ValueError("email codes are only for verifying an address (email login uses a password)")
    if (purpose == "login") != (user_id is None):
        raise ValueError("contact and reauth codes are bound to a user; login codes are not")
    _limit(conn, ident, ip)
    if purpose == "login":
        where = ("phone = %s AND phone_verified_at IS NOT NULL AND active" if ident.kind == "phone"
                 else "email = %s AND email_verified_at IS NOT NULL")
        user = conn.execute(f"SELECT id, language FROM users WHERE {where}", (ident.value,)).fetchone()  # noqa: S608
        lang, recipient = (user["language"], user["id"]) if user else (language, None)
    else:
        lang, recipient = language, user_id

    col = ident.kind
    # SQL text from fixed fragments: col is Identifier.kind, 'phone' or 'email' (a column name); values are parameters.
    # nosemgrep: nivasgo-sql-built-with-string-formatting
    conn.execute(f"""UPDATE otp_challenges SET consumed_at = now()
                     WHERE {col} = %s AND purpose = %s AND user_id IS NOT DISTINCT FROM %s
                       AND consumed_at IS NULL""", (ident.value, purpose, user_id))  # noqa: S608
    code = f"{secrets.randbelow(10 ** settings.otp_length):0{settings.otp_length}d}"
    token = secrets.token_urlsafe(32) if (ident.kind == "email" and purpose == "contact") else None
    challenge = conn.execute(
        # SQL text from fixed fragments: col is Identifier.kind, 'phone' or 'email' (a column name).
        # nosemgrep: nivasgo-sql-built-with-string-formatting
        f"""INSERT INTO otp_challenges ({col}, purpose, user_id, session_id, code_hash, expires_at, link_hash,
                                        link_expires_at)
            VALUES (%s, %s, %s, %s, 'pending', now() + make_interval(secs => %s), %s,
                    CASE WHEN %s THEN now() + make_interval(secs => %s) END) RETURNING id""",  # noqa: S608
        (ident.value, purpose, user_id, session_id, settings.otp_ttl_seconds, link_hash(token) if token else None,
         token is not None, LINK_TTL_SECONDS)).fetchone()
    conn.execute("UPDATE otp_challenges SET code_hash = %s WHERE id = %s",
                 (_code_hash(challenge["id"], code), challenge["id"]))
    if ident.kind == "phone":
        notify(conn, event_key="auth.otp", channels=["sms_dlt", "whatsapp"], language=lang,
               variables={"code": code}, to_phone=ident.value, user_id=recipient)
    else:  # emails get codes only to verify an address added to an account (email login uses a password)
        notify(conn, event_key="account.verify_email", channels=["email_ses"], language=lang,
               variables={"code": code, "link": f"{settings.web_base_url}/verify-email?token={token}"},
               to_email=ident.value, user_id=recipient)


def verify_code(conn: psycopg.Connection, ident: Identifier, code: str, ip: str, *,
                purpose: Purpose = "login", user_id: UUID | None = None,
                consume: bool = True) -> UUID:
    """Check the latest live code for the identifier. Wrong codes count as attempts (committed even though
    the request fails). Returns the challenge id. With consume=False the code stays usable (used when the
    caller must first collect terms acceptance)."""
    ratelimit.hit(conn, "otp_verify_ip", ip, settings.otp_verify_per_ip)
    row = conn.execute(
        # SQL text from fixed fragments: ident.kind is 'phone' or 'email' (a column name); values are parameters.
        # nosemgrep: nivasgo-sql-built-with-string-formatting
        f"""SELECT id, code_hash, attempts FROM otp_challenges
            WHERE {ident.kind} = %s AND purpose = %s AND user_id IS NOT DISTINCT FROM %s
              AND consumed_at IS NULL AND expires_at > now()
            ORDER BY created_at DESC LIMIT 1 FOR UPDATE""",  # noqa: S608
        (ident.value, purpose, user_id)).fetchone()
    if not row:
        conn.commit()  # keep the rate-limit event
        security_event("code_invalid", identifier=ident.value, ip=ip, purpose=purpose, reason="no_live_code")
        raise ApiError(401, "otp_invalid")
    if not hmac.compare_digest(row["code_hash"], _code_hash(row["id"], code)):
        attempts = row["attempts"] + 1
        locked = attempts >= settings.otp_max_attempts
        conn.execute("""UPDATE otp_challenges SET attempts = %s,
                            consumed_at = CASE WHEN %s THEN now() ELSE consumed_at END WHERE id = %s""",
                     (attempts, locked, row["id"]))
        conn.commit()
        security_event("code_invalid", identifier=ident.value, ip=ip, purpose=purpose, attempts=attempts,
                       locked=locked)
        raise ApiError(401, "otp_attempts_exceeded" if locked else "otp_invalid")
    if consume:
        conn.execute("UPDATE otp_challenges SET consumed_at = now() WHERE id = %s", (row["id"],))
    return row["id"]


def use_link(conn: psycopg.Connection, token: str, ip: str) -> dict:
    """A verify link from an email: one use, 24 hours. Returns the challenge's email, user and session."""
    ratelimit.hit(conn, "otp_verify_ip", ip, settings.otp_verify_per_ip)
    row = conn.execute(
        """UPDATE otp_challenges SET consumed_at = now()
           WHERE link_hash = %s AND consumed_at IS NULL AND link_expires_at > now()
           RETURNING email, user_id, session_id""", (link_hash(token),)).fetchone()
    if not row:
        conn.commit()
        security_event("link_invalid", ip=ip)
        raise ApiError(401, "link_invalid")
    return row

