"""Step-up re-authentication, "Confirm it's you" (docs/adr/0022).

A stolen session (a copied cookie or refresh token) must not be able to take over the account. So the
changes that would let someone keep it — a new mobile number, a new email when one is already verified,
the first password, a new password — and the self-service erasure request need the session to have
proved its user again in the last 10 minutes:

- the current password, or
- a 6-digit code sent to the account's CURRENT mobile (purpose 'reauth', bound to the user; a code sent
  to any other number, or for another purpose, never counts). Only while MOBILE_LOGIN_ENABLED, and never from
  the admin console (docs/adr/0036 §2-3).

Logging in counts as proving it (`auth_sessions.reauth_at` is set when a session starts). Without a
recent proof the API answers 403 `reauth_required`; the apps then show "Confirm it's you" and retry.
Attempts are rate limited per user and IP, and every success or failure is written to the audit log
(never the password or code).
"""
from datetime import datetime
from typing import Literal

import psycopg

from app.auth import CurrentUser, audit
from app.config import settings
from app.errors import ApiError
from app.security import otp, passwords, ratelimit
from app.security.otp import Identifier

WINDOW_SECONDS = 10 * 60
ATTEMPTS_PER_USER = (5, 15 * 60)


def require_recent(conn: psycopg.Connection, user: CurrentUser, *, by_code: bool = False) -> None:
    """403 reauth_required unless this session proved its user in the last 10 minutes. by_code: only a code to the
    account's mobile counts (403 reauth_code_required after a password)."""
    row = conn.execute("""SELECT reauth_at > now() - make_interval(secs => %s) AS fresh, reauth_method
                          FROM auth_sessions WHERE id = %s""", (WINDOW_SECONDS, user.session_id)).fetchone()
    if not row or not row["fresh"]:
        raise ApiError(403, "reauth_code_required" if by_code else "reauth_required")
    if by_code and row["reauth_method"] != "phone_code":
        raise ApiError(403, "reauth_code_required")


def send_code(conn: psycopg.Connection, user: CurrentUser, ip: str) -> None:
    """A code to the account's own, current mobile. The number is never taken from the request. Only while mobile
    login is on (403 mobile_login_off otherwise, and always from the admin console): a password still works."""
    otp.require_mobile_login(user.client)
    _require_proven_phone(conn, user)
    otp.request_code(conn, Identifier("phone", user.phone), ip, user.language, purpose="reauth", user_id=user.id)


def _require_proven_phone(conn: psycopg.Connection, user: CurrentUser) -> None:
    """A code proves the person only at a number the account proved: a contact number typed in while mobile login
    was off (POST /me/contact/phone) is no second factor (403 phone_not_verified; the password still works)."""
    row = conn.execute("SELECT phone_verified_at IS NOT NULL AS ok FROM users WHERE id = %s", (user.id,)).fetchone()
    if not row or not row["ok"]:
        raise ApiError(403, "phone_not_verified")


def confirm(conn: psycopg.Connection, user: CurrentUser, ip: str, *, password: str | None = None,
            phone_code: str | None = None) -> datetime:
    """Check the password or the reauth code and mark the session. Returns until when it counts.
    Wrong password: 401 password_incorrect; wrong code: 401 otp_invalid (both audited and committed)."""
    method: Literal["password", "phone_code"] = "password" if password else "phone_code"
    if not password and not phone_code:
        raise ApiError(422, "reauth_required")
    if not password:
        otp.require_mobile_login(user.client)
        _require_proven_phone(conn, user)
    ratelimit.hit(conn, "reauth_user", str(user.id), ATTEMPTS_PER_USER)
    ratelimit.hit(conn, "reauth_ip", ip, settings.otp_verify_per_ip)
    try:
        if password:
            pw_hash = conn.execute("SELECT password_hash FROM users WHERE id = %s", (user.id,)).fetchone()
            if not passwords.verify(pw_hash["password_hash"] if pw_hash else None, password):
                raise ApiError(401, "password_incorrect")
        else:
            otp.verify_code(conn, Identifier("phone", user.phone), phone_code or "", ip, purpose="reauth",
                            user_id=user.id)
    except ApiError as e:
        if e.status == 401:
            audit(conn, user.id, "auth.reauth_failed", "auth_session", str(user.session_id), {"method": method})
            conn.commit()  # keep the attempt and the audit row
        raise
    row = conn.execute("""UPDATE auth_sessions SET reauth_at = now(), reauth_method = %s WHERE id = %s
                          RETURNING reauth_at + make_interval(secs => %s) AS until""",
                       (method, user.session_id, WINDOW_SECONDS)).fetchone()
    audit(conn, user.id, "auth.reauth", "auth_session", str(user.session_id), {"method": method})
    return row["until"]
