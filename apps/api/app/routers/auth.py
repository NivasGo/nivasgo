"""Login by a code to a mobile number or an email, sign-up, token refresh/logout and TOTP
(docs/adr/0013, 0022). There are no passwords.

Flow: POST /otp/request (phone or email) -> 6-digit code by SMS/WhatsApp or email -> POST /otp/verify.
- The identifier has an account (a phone, or a *verified* email): logged in (access + refresh tokens).
- It has none: "finish_account" with a short-lived signup token -> POST /signup/finish (name; a mobile
  number with its code when it started from an email). Sign-up and guest forms send `profile` with the
  verify call instead, which creates the account at once (or logs into the existing one).
Platform roles and authority_user then enrol (/totp/enroll + /totp/confirm) or verify (/totp/verify)
TOTP in the same session before their privileged grants count, however they logged in.
"""
from datetime import datetime
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field, model_validator

from app import accounts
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
from app.security.otp import Identifier
from app.security.tokens import Tokens, create_session, revoke_session, rotate_refresh

router = APIRouter(prefix="/auth", tags=["auth"])

PHONE_PATTERN = r"^\+91[6-9]\d{9}$"
EMAIL_PATTERN = r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$"
Phone = Field(pattern=PHONE_PATTERN, description="Indian mobile number in E.164, e.g. +919876543210")
Language = Literal["en", "te"]
Client = Literal["web", "admin", "mobile"]


def _phone_field():
    return Field(default=None, pattern=PHONE_PATTERN, description="Indian mobile number in E.164")


def _email_field(description: str = "Email address"):
    return Field(default=None, pattern=EMAIL_PATTERN, max_length=254, description=description)


class _OneIdentifier(BaseModel):
    phone: str | None = _phone_field()
    email: str | None = _email_field()

    @model_validator(mode="after")
    def exactly_one(self):
        if (self.phone is None) == (self.email is None):
            raise ValueError("Give a phone or an email, not both")
        return self

    @property
    def ident(self) -> Identifier:
        return Identifier.of(self.phone, self.email)


class OtpRequestIn(_OneIdentifier):
    language: Language = "en"


class OtpRequested(BaseModel):
    """Identical whether or not the phone or email has an account."""

    expires_in_seconds: int
    resend_after_seconds: int


class Profile(BaseModel):
    """What a sign-up or guest form collects. Used only when the account is new, or to fill what an existing
    account lacks (a name; an email, which gets a code + link)."""

    name: str = Field(min_length=2, max_length=80)
    email: str | None = _email_field("Saved unverified; a code and link are sent to it")


class OtpVerifyIn(_OneIdentifier):
    code: str = Field(pattern=r"^\d{6}$")
    client: Client
    accept_terms: bool = Field(default=False, description="Required for a new account: accepts the current "
                               "terms of use and privacy notice")
    language: Language = "en"
    profile: Profile | None = Field(default=None, description="Sign-up and guest requests: create the account "
                                    "now (by mobile only), or log into the existing one")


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
    email: str | None = Field(description="Verified, or waiting for verification (see email_verified)")
    email_verified: bool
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


class SignupPending(BaseModel):
    signup_token: str = Field(description="Valid 15 minutes, once. Never log it.")
    expires_at: datetime
    verified: Literal["phone", "email"] = Field(description="What the code just proved")
    needs: list[Literal["name", "phone"]] = Field(description="What /auth/signup/finish still needs")


class VerifyResult(BaseModel):
    status: Literal["logged_in", "finish_account"]
    auth: AuthResult | None = Field(default=None, description="When logged in")
    signup: SignupPending | None = Field(default=None, description="When the identifier has no account yet")


class FinishIn(BaseModel):
    signup_token: str = Field(min_length=20, max_length=100)
    name: str = Field(min_length=2, max_length=80)
    client: Literal["web", "mobile"]
    language: Language = "en"
    accept_terms: bool = Field(description="Must be true: accepts the current terms of use and privacy notice")
    email: str | None = _email_field("Optional when the mobile was verified (owners give one); a code and link "
                                     "are sent to it")
    phone: str | None = _phone_field()
    phone_code: str | None = Field(default=None, pattern=r"^\d{6}$",
                                   description="Needed with `phone` when the sign-up started from an email")


class LinkIn(BaseModel):
    token: str = Field(min_length=20, max_length=100)


class LinkResult(BaseModel):
    status: Literal["verified"]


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
    u = conn.execute("SELECT id, phone, name, email, email_verified_at, language FROM users WHERE id = %s",
                     (user_id,)).fetchone()
    s = conn.execute("SELECT client, totp_verified_at FROM auth_sessions WHERE id = %s", (session_id,)).fetchone()
    grants = load_grants(conn, user_id)
    return Me(
        id=str(u["id"]), phone=u["phone"], name=u["name"], email=u["email"],
        email_verified=u["email_verified_at"] is not None, language=u["language"], session_id=str(session_id),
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
    """Sends a 6-digit code to a mobile number (SMS, WhatsApp fallback) or an email address. Always sent, and
    the same response, whether or not it has an account."""
    otp.request_code(conn, body.ident, client_ip(request), body.language)
    return OtpRequested(expires_in_seconds=settings.otp_ttl_seconds, resend_after_seconds=30)


def _start(conn: psycopg.Connection, user: dict, client: str) -> AuthResult:
    """The one place a session starts after a code: blocked accounts, admin access, audit."""
    if not user["active"]:
        raise ApiError(403, "forbidden", "Account disabled")
    privileged = user_is_privileged(conn, user["id"])
    if client == "admin" and not privileged:
        raise ApiError(403, "forbidden", "This account has no admin access")
    tokens = create_session(conn, user["id"], client, privileged=privileged)
    conn.execute("UPDATE users SET last_login_at = now() WHERE id = %s", (user["id"],))
    audit(conn, user["id"], "auth.login", "auth_session", str(tokens.session_id), {"client": client})
    return _result(conn, tokens, user["id"])


def _accept_terms(conn: psycopg.Connection, user_id) -> None:
    conn.execute("""UPDATE users SET terms_version = %s, terms_accepted_at = now(), privacy_version = %s,
                        privacy_accepted_at = now() WHERE id = %s""",
                 (settings.terms_version, settings.privacy_notice_version, user_id))
    audit(conn, user_id, "account.terms_accepted", "user", str(user_id), {"terms_version": settings.terms_version})


def _name(raw: str) -> str:
    name = " ".join(raw.split())
    if len(name) < 2:
        raise ApiError(422, "validation_failed", "Give your name")
    return name


@router.post("/otp/verify", response_model=VerifyResult)
def verify_otp(body: OtpVerifyIn, request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Checks the code. An identifier with an account logs in. One without gets a signup token to finish
    creating the account, unless `profile` came with it (sign-up and guest forms, by mobile), which creates
    the account now. A new account needs `accept_terms: true` (the code stays valid until then)."""
    ip, ident = client_ip(request), body.ident
    user = accounts.find_user(conn, ident)
    creating = user is None and body.profile is not None and body.client != "admin"
    needs_terms = creating or (user is not None and user["terms_accepted_at"] is None)
    if needs_terms and not body.accept_terms:
        otp.verify_code(conn, ident, body.code, ip, consume=False)  # proves the code first: no enumeration
        raise ApiError(422, "terms_not_accepted")
    otp.verify_code(conn, ident, body.code, ip)

    if user is None and body.client == "admin":
        raise ApiError(403, "forbidden", "This account has no admin access")
    if user is None and not creating:
        token, expires = accounts.issue_ticket(conn, ident)
        return VerifyResult(status="finish_account", signup=SignupPending(
            signup_token=token, expires_at=expires, verified=ident.kind,
            needs=["name"] if ident.kind == "phone" else ["name", "phone"]))
    if creating:
        if ident.kind != "phone":
            raise ApiError(422, "validation_failed", "Sign up with your mobile number")
        user = accounts.create_account(conn, phone=ident.value, name=_name(body.profile.name), language=body.language,
                                       via="signup")
        if body.profile.email:
            accounts.offer_email(conn, user["id"], body.profile.email, ip)
    else:
        if user["terms_accepted_at"] is None:
            _accept_terms(conn, user["id"])
        if body.profile and body.client != "admin":
            accounts.fill_profile(conn, user, name=_name(body.profile.name), email=body.profile.email, ip=ip)
    return VerifyResult(status="logged_in", auth=_start(conn, user, body.client))


@router.post("/signup/finish", response_model=AuthResult)
def finish_signup(body: FinishIn, request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Finish creating your account after a verified code. Started from a mobile: a name (and an optional
    email, which gets a code + link). Started from an email: a name and a mobile number with its code; if
    that number already has an account, you are logged into it and the email is added to it."""
    if not body.accept_terms:
        raise ApiError(422, "terms_not_accepted")
    ip, name = client_ip(request), _name(body.name)
    ticket = accounts.peek_ticket(conn, body.signup_token)
    verified_email = None
    if ticket.ident.kind == "phone":
        phone = ticket.ident.value
    else:
        if not body.phone or not body.phone_code:
            raise ApiError(422, "validation_failed", "Add your mobile number and its code")
        otp.verify_code(conn, Identifier("phone", body.phone), body.phone_code, ip)
        phone, verified_email = body.phone, ticket.ident.value
    accounts.use_ticket(conn, ticket)

    user = accounts.find_user(conn, Identifier("phone", phone))
    if user is None:
        user = accounts.create_account(conn, phone=phone, name=name, language=body.language,
                                       verified_email=verified_email, via="finish")
    else:  # created meanwhile, or the number was already registered: log into that account
        if user["terms_accepted_at"] is None:
            _accept_terms(conn, user["id"])
        accounts.fill_profile(conn, user, name=name, email=None, ip=ip)
        if verified_email and not user["email_verified_at"]:
            accounts.confirm_email(conn, user["id"], verified_email, via="signup")
    if body.email and not verified_email:
        accounts.offer_email(conn, user["id"], body.email, ip)
    return _start(conn, user, body.client)


@router.post("/email/verify-link", response_model=LinkResult)
def verify_email_link(body: LinkIn, request: Request,
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The link in a "verify your email" message. One use, 24 hours. No login needed: the link itself proves
    the person reads that inbox."""
    row = otp.use_link(conn, body.token, client_ip(request))
    accounts.confirm_email(conn, row["user_id"], row["email"], via="link")
    return LinkResult(status="verified")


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
