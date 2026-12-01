"""Phone OTP login, token refresh/logout and TOTP (docs/adr/0013).

Flow: POST /otp/request -> code by SMS (WhatsApp fallback) -> POST /otp/verify -> access + refresh
tokens. Platform roles and authority_user then enrol (/totp/enroll + /totp/confirm) or verify
(/totp/verify) TOTP in the same session before their privileged grants count.
"""
from datetime import datetime
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app.auth import (
    PRIVILEGED_ROLES,
    CurrentUser,
    audit,
    client_ip,
    load_grants,
    require_authenticated,
    user_is_privileged,
)
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.security import otp, totp
from app.security.tokens import Tokens, create_session, revoke_session, rotate_refresh

router = APIRouter(prefix="/auth", tags=["auth"])

Phone = Field(pattern=r"^\+91[6-9]\d{9}$", description="Indian mobile number in E.164, e.g. +919876543210")
Language = Literal["en", "te"]
Client = Literal["web", "admin", "mobile"]


class OtpRequestIn(BaseModel):
    phone: str = Phone
    language: Language = "en"


class OtpRequested(BaseModel):
    """Identical for known and unknown numbers."""

    expires_in_seconds: int
    resend_after_seconds: int


class OtpVerifyIn(BaseModel):
    phone: str = Phone
    code: str = Field(pattern=r"^\d{6}$")
    client: Client
    accept_terms: bool = Field(default=False, description="Required for a new account: accepts the current "
                               "terms of use and privacy notice")
    language: Language = "en"


class GrantOut(BaseModel):
    id: str
    role: Literal["tenant", "owner", "warden", "staff", "platform_admin", "support", "finance", "moderator",
                  "authority_user"]
    operator_id: str | None
    authority_org_id: str | None


class MfaState(BaseModel):
    required: bool = Field(description="User holds a platform/authority role")
    enrolled: bool
    satisfied: bool = Field(description="TOTP verified in this session")


class Me(BaseModel):
    id: str
    phone: str
    name: str | None
    language: Language
    grants: list[GrantOut]
    mfa: MfaState
    session_id: str
    client: Client


class AuthResult(BaseModel):
    access_token: str
    access_token_expires_at: datetime
    refresh_token: str
    refresh_token_expires_at: datetime
    token_type: Literal["Bearer"] = "Bearer"
    me: Me


class RefreshIn(BaseModel):
    refresh_token: str = Field(min_length=20)


class LogoutResult(BaseModel):
    status: Literal["logged_out"]


class TotpEnrollment(BaseModel):
    otpauth_uri: str = Field(description="Show as a QR code. Contains the secret: never log or store it.")
    secret: str = Field(description="Base32 secret for manual entry")


class TotpCodeIn(BaseModel):
    code: str = Field(pattern=r"^\d{6}$")


class TotpVerifyIn(BaseModel):
    code: str | None = Field(default=None, pattern=r"^\d{6}$")
    recovery_code: str | None = Field(default=None, min_length=6, max_length=20)


class TotpConfirmed(BaseModel):
    recovery_codes: list[str] = Field(description="Shown once. Each works once if the authenticator is lost.")
    mfa: MfaState


def build_me(conn: psycopg.Connection, user_id, session_id) -> Me:
    u = conn.execute("SELECT id, phone, name, language FROM users WHERE id = %s", (user_id,)).fetchone()
    s = conn.execute("SELECT client, totp_verified_at FROM auth_sessions WHERE id = %s", (session_id,)).fetchone()
    grants = load_grants(conn, user_id)
    return Me(
        id=str(u["id"]), phone=u["phone"], name=u["name"], language=u["language"], session_id=str(session_id),
        client=s["client"],
        grants=[GrantOut(id=str(g.id), role=g.role, operator_id=str(g.operator_id) if g.operator_id else None,
                         authority_org_id=str(g.authority_org_id) if g.authority_org_id else None) for g in grants],
        mfa=MfaState(required=any(g.role in PRIVILEGED_ROLES for g in grants),
                     enrolled=totp.is_enrolled(conn, user_id), satisfied=s["totp_verified_at"] is not None))


def _result(conn, tokens: Tokens, user_id) -> AuthResult:
    return AuthResult(access_token=tokens.access_token, access_token_expires_at=tokens.access_token_expires_at,
                      refresh_token=tokens.refresh_token, refresh_token_expires_at=tokens.refresh_token_expires_at,
                      me=build_me(conn, user_id, tokens.session_id))


@router.post("/otp/request", status_code=202, response_model=OtpRequested)
def request_otp(body: OtpRequestIn, request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Sends a login code. Same response whether or not the number has an account."""
    otp.request_otp(conn, body.phone, client_ip(request), body.language)
    return OtpRequested(expires_in_seconds=settings.otp_ttl_seconds, resend_after_seconds=30)


@router.post("/otp/verify", response_model=AuthResult)
def verify_otp(body: OtpVerifyIn, request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Checks the code and starts a session. The first login for a new number creates a tenant
    account and needs `accept_terms: true` (the code stays valid until then)."""
    ip = client_ip(request)
    user = conn.execute("SELECT id, terms_accepted_at, active FROM users WHERE phone = %s", (body.phone,)).fetchone()
    needs_terms = user is None or user["terms_accepted_at"] is None
    if needs_terms and not body.accept_terms:
        otp.verify_otp(conn, body.phone, body.code, ip, consume=False)  # proves the code first: no enumeration
        raise ApiError(422, "terms_not_accepted")
    otp.verify_otp(conn, body.phone, body.code, ip)

    if user is None:
        user = conn.execute(
            """INSERT INTO users (phone, language, terms_version, terms_accepted_at, privacy_version,
                                  privacy_accepted_at)
               VALUES (%s, %s, %s, now(), %s, now()) RETURNING id, active""",
            (body.phone, body.language, settings.terms_version, settings.privacy_notice_version)).fetchone()
        conn.execute("INSERT INTO role_grants (user_id, role) VALUES (%s, 'tenant')", (user["id"],))
        audit(conn, user["id"], "account.created", "user", str(user["id"]),
              {"terms_version": settings.terms_version, "privacy_version": settings.privacy_notice_version})
    elif needs_terms:
        conn.execute("""UPDATE users SET terms_version = %s, terms_accepted_at = now(), privacy_version = %s,
                            privacy_accepted_at = now() WHERE id = %s""",
                     (settings.terms_version, settings.privacy_notice_version, user["id"]))
        audit(conn, user["id"], "account.terms_accepted", "user", str(user["id"]),
              {"terms_version": settings.terms_version})
    if not user["active"]:
        raise ApiError(403, "forbidden", "Account disabled")

    privileged = user_is_privileged(conn, user["id"])
    if body.client == "admin" and not privileged:
        raise ApiError(403, "forbidden", "This account has no admin access")
    tokens = create_session(conn, user["id"], body.client, privileged=privileged)
    conn.execute("UPDATE users SET last_login_at = now() WHERE id = %s", (user["id"],))
    audit(conn, user["id"], "auth.login", "auth_session", str(tokens.session_id), {"client": body.client})
    return _result(conn, tokens, user["id"])


@router.post("/refresh", response_model=AuthResult)
def refresh(body: RefreshIn, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Rotates the refresh token. Re-using an old one revokes the whole session (theft detection)."""
    tokens, info = rotate_refresh(conn, body.refresh_token, is_privileged=user_is_privileged)
    return _result(conn, tokens, info["user_id"])


@router.post("/logout", response_model=LogoutResult)
def logout(user: CurrentUser = Depends(require_authenticated),
           conn: psycopg.Connection = Depends(get_conn, scope="function")):
    revoke_session(conn, user.session_id, "logout")
    return LogoutResult(status="logged_out")


@router.post("/totp/enroll", response_model=TotpEnrollment)
def totp_enroll(user: CurrentUser = Depends(require_authenticated),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Starts TOTP enrolment (or restarts an unconfirmed one). Shows the secret once."""
    if totp.is_enrolled(conn, user.id):
        raise ApiError(409, "totp_already_enrolled")
    secret, uri = totp.start_enrolment(conn, user.id, label=user.phone)
    audit(conn, user.id, "auth.totp_enrolment_started", "user", str(user.id))
    return TotpEnrollment(otpauth_uri=uri, secret=secret)


def _totp_failure(conn: psycopg.Connection, user: CurrentUser) -> None:
    row = conn.execute("""UPDATE auth_sessions SET totp_failures = totp_failures + 1 WHERE id = %s
                          RETURNING totp_failures""", (user.session_id,)).fetchone()
    if row["totp_failures"] >= 5:
        revoke_session(conn, user.session_id, "totp_failures")
        audit(conn, user.id, "auth.totp_lockout", "auth_session", str(user.session_id))
    conn.commit()
    raise ApiError(401, "totp_invalid")


@router.post("/totp/confirm", response_model=TotpConfirmed)
def totp_confirm(body: TotpCodeIn, user: CurrentUser = Depends(require_authenticated),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirms enrolment with a first code; marks this session verified; returns recovery codes."""
    if totp.is_enrolled(conn, user.id):
        raise ApiError(409, "totp_already_enrolled")
    if not totp.check_code(conn, user.id, body.code, require_confirmed=False):
        _totp_failure(conn, user)
    codes = totp.confirm(conn, user.id)
    conn.execute("UPDATE auth_sessions SET totp_verified_at = now() WHERE id = %s", (user.session_id,))
    audit(conn, user.id, "auth.totp_enrolled", "user", str(user.id))
    return TotpConfirmed(recovery_codes=codes, mfa=build_me(conn, user.id, user.session_id).mfa)


@router.post("/totp/verify", response_model=MfaState)
def totp_verify(body: TotpVerifyIn, user: CurrentUser = Depends(require_authenticated),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Second factor for this session: an authenticator code, or a one-time recovery code."""
    ok = False
    if body.code:
        ok = totp.check_code(conn, user.id, body.code, require_confirmed=True)
    elif body.recovery_code:
        ok = totp.is_enrolled(conn, user.id) and totp.use_recovery_code(conn, user.id, body.recovery_code)
        if ok:
            audit(conn, user.id, "auth.recovery_code_used", "user", str(user.id))
    if not ok:
        _totp_failure(conn, user)
    conn.execute("UPDATE auth_sessions SET totp_verified_at = now(), totp_failures = 0 WHERE id = %s",
                 (user.session_id,))
    audit(conn, user.id, "auth.totp_verified", "auth_session", str(user.session_id))
    return build_me(conn, user.id, user.session_id).mfa
