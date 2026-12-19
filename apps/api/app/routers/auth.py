"""Login, sign-up, token refresh/logout and TOTP (docs/adr/0013, 0022, 0036).

- Email (docs/adr/0036): POST /signup (name, email, password, mobile as a contact, terms; owners also a business
  name) signs in at once and sends a verify link (POST /email/verify-link; POST /email/resend for a new one). An
  email that already has an account gets "You already have an account" and the answer says only "check_email".
  POST /password/login with email + password works before the email is verified.
- Everything below that needs an SMS answers 403 `mobile_login_off` unless MOBILE_LOGIN_ENABLED (GET /options
  tells the apps what to show), and never takes client "admin": the admin console signs in by email only.
- Mobile: POST /otp/request -> 6-digit code by SMS (WhatsApp fallback) -> POST /otp/verify. A number with
  an account logs in; one without gets a short-lived signup token -> POST /signup/finish (name; optional
  email, with a password). Sign-up and guest forms send `profile` with the verify call instead, which
  creates the account at once (or logs into the existing one).
- Email: POST /password/login (an email with a password set). Wrong email or wrong password: the
  same 401 "Email or password is incorrect", same timing. 5 failures: 15-minute cool-down for that email.
  POST /password/forgot and /password/reset for "Forgot password?".
Platform roles and authority_user then enrol (/totp/enroll + /totp/confirm) or verify (/totp/verify)
TOTP in the same session before their privileged grants count, however they logged in.
"""
from datetime import datetime
from typing import Literal

import psycopg
from fastapi import APIRouter, Depends, Header, Request
from pydantic import BaseModel, Field, model_validator

from app import accounts, devices
from app import permissions as perm
from app.auth import (
    CurrentUser,
    audit,
    client_ip,
    load_grants,
    needs_totp,
    require_authenticated,
    user_is_privileged,
)
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.integrations import turnstile
from app.languages import Language
from app.security import otp, ratelimit, totp
from app.security.events import keyed_hash, security_event
from app.security.otp import Identifier
from app.security.tokens import (
    Tokens,
    create_session,
    revoke_by_refresh,
    revoke_session,
    revoke_user_sessions,
    rotate_refresh,
)

router = APIRouter(prefix="/auth", tags=["auth"])

PHONE_PATTERN = r"^\+91[6-9]\d{9}$"
EMAIL_PATTERN = r"^[^@\s]{1,64}@[^@\s]+\.[^@\s]{2,}$"
Phone = Field(pattern=PHONE_PATTERN, description="Indian mobile number in E.164, e.g. +919000443210")
Client = Literal["web", "admin", "mobile"]
AppClient = Literal["web", "mobile"]  # the apps that may sign up; the admin console only logs in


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


class OtpRequestIn(BaseModel):
    phone: str = Phone
    language: Language = "en"


class OtpRequested(BaseModel):
    """Identical whether or not the phone or email has an account."""

    expires_in_seconds: int
    resend_after_seconds: int


Password = Field(min_length=1, max_length=256, description="Never logged, returned or audited")


class Profile(BaseModel):
    """What a sign-up or guest form collects. Used only when the account is new, or to fill what an existing
    account lacks (a name; a password; an email, which gets a code + link, or a "you already have an
    account" email if another account verified it)."""

    name: str = Field(min_length=2, max_length=80)
    email: str | None = _email_field("Saved unverified; a code and link are sent to it")
    password: str | None = Field(default=None, min_length=1, max_length=256,
                                 description="Sign-up: logs in with the mobile (or the email) from then on. "
                                 "Required when an email is given; owners always give one, tenants may skip")
    purpose: Literal["signup", "guest"] = Field(default="signup", description="Guests give no password")


class OtpVerifyIn(BaseModel):
    phone: str = Phone
    code: str = Field(pattern=r"^\d{6}$")
    client: Client = Field(description="\"admin\" is always refused (403 mobile_login_off)")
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
    required: bool = Field(description="TOTP is needed in this session before some of the user's roles count: a "
                           "platform/authority role, or an owner/warden/staff role once an authenticator is added")
    optional: bool = Field(description="The user may add (or remove) an authenticator app: owners, wardens and staff "
                           "without a platform/authority role")
    enrolled: bool
    satisfied: bool = Field(description="TOTP verified in this session (always true when qa_off)")
    qa_off: bool = Field(description="TOTP_REQUIRED=false on this server (local and QA only, never production): "
                                     "no authenticator step; the admin console shows 'Authenticator off (QA)'")


class Me(BaseModel):
    id: str
    phone: str
    phone_verified: bool = Field(default=True, description="Proven by a code. False: a contact number typed in "
                                 "while mobile login is off (not used to log in)")
    name: str | None
    email: str | None = Field(description="Verified, or waiting for verification (see email_verified)")
    email_verified: bool
    has_password: bool = Field(description="Email + password login works (mobile + password too while mobile "
                               "login is on)")
    password_prompt: bool = Field(default=False, description="Show \"Set a password to log in faster\": no "
                                  "password yet and not dismissed in the last 7 days")
    language: Language
    signup_business_name: str | None = Field(default=None, description="\"Property name or legal name\" from the "
                                             "owner sign-up form: \"List your property\" starts with it")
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
    needs: list[Literal["name"]] = Field(description="What /auth/signup/finish still needs")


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
    email: str | None = _email_field("Optional (owners give one); a code and link are sent to it")
    password: str | None = Field(default=None, min_length=1, max_length=256,
                                 description="Mobile (and email) login from then on. Required with an email")


class AuthOptions(BaseModel):
    mobile_login: bool = Field(description="Mobile login, mobile sign-up, SMS codes and the phone password reset "
                               "are available (MOBILE_LOGIN_ENABLED). Off: show email + password only")


class SignupIn(BaseModel):
    """The sign-up form (docs/adr/0036 §4). The mobile is saved as a contact: not verified, not for logging in."""

    name: str = Field(min_length=2, max_length=80)
    email: str = Field(pattern=EMAIL_PATTERN, max_length=254, description="Your login; a verify link is sent to it")
    password: str = Password
    phone: str = Phone
    accept_terms: bool = Field(description="Must be true: accepts the current terms of use and privacy notice")
    language: Language = "en"
    client: AppClient
    turnstile_token: str | None = Field(default=None, max_length=2048,
                                        description="Cloudflare Turnstile token; required from web and admin")
    business_name: str | None = Field(default=None, min_length=3, max_length=80,
                                      description="Owners: \"Property name or legal name\", used as the business "
                                                  "name when they list their first property")


class SignupResult(BaseModel):
    """Same shape for a new account and for an email that already has one (that inbox is told instead). Screens
    say "Check your email" in both cases."""

    status: Literal["signed_in", "check_email"] = Field(
        description="signed_in: a new account, logged in (auth set); check_email: nothing more to show here")
    auth: AuthResult | None = Field(default=None, description="Only for signed_in")


class LinkIn(BaseModel):
    token: str = Field(min_length=20, max_length=100)


class LinkResult(BaseModel):
    status: Literal["verified"]


class PasswordLoginIn(_OneIdentifier):
    """Email + password (any account), or mobile + password while MOBILE_LOGIN_ENABLED is on."""

    password: str = Password
    client: Client
    turnstile_token: str | None = Field(default=None, max_length=2048,
                                        description="Cloudflare Turnstile token; required from web and admin")


class ForgotIn(_OneIdentifier):
    """Email: a reset link. Mobile: a reset code to that mobile (then POST /auth/password/reset-code)."""

    language: Language = "en"


class ResetCodeIn(BaseModel):
    phone: str = Phone
    code: str = Field(pattern=r"^\d{6}$")
    password: str = Password
    client: Literal["web", "mobile"]


class ResetIn(BaseModel):
    token: str = Field(min_length=20, max_length=100)
    password: str = Password


class Done(BaseModel):
    status: Literal["sent", "reset", "dismissed"]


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
    u = conn.execute("""SELECT id, phone, phone_verified_at IS NOT NULL AS phone_verified, name, email,
                                email_verified_at, password_hash IS NOT NULL AS has_password,
                                language, signup_business_name,
                                password_hash IS NULL AND (password_prompt_dismissed_at IS NULL
                                    OR password_prompt_dismissed_at < now() - make_interval(days => %s)) AS prompt
                           FROM users WHERE id = %s""", (accounts.PASSWORD_PROMPT_DAYS, user_id)).fetchone()
    s = conn.execute("SELECT client, totp_verified_at FROM auth_sessions WHERE id = %s", (session_id,)).fetchone()
    grants = load_grants(conn, user_id)
    return Me(
        id=str(u["id"]), phone=u["phone"], phone_verified=u["phone_verified"], name=u["name"], email=u["email"],
        email_verified=u["email_verified_at"] is not None, has_password=u["has_password"], language=u["language"],
        password_prompt=u["prompt"], signup_business_name=u["signup_business_name"],
        session_id=str(session_id),
        client=s["client"],
        grants=[GrantOut(id=str(g.id), role=g.role, operator_id=str(g.operator_id) if g.operator_id else None,
                         authority_org_id=str(g.authority_org_id) if g.authority_org_id else None) for g in grants],
        mfa=_mfa_state(grants, totp.is_enrolled(conn, user_id), s["totp_verified_at"] is not None))


def _mfa_state(grants, enrolled: bool, satisfied: bool) -> MfaState:
    privileged = any(perm.is_privileged(g.role) for g in grants)
    return MfaState(required=any(needs_totp(g.role, enrolled) for g in grants),
                    optional=not privileged and any(perm.ROLES[g.role].scope == perm.OPERATOR for g in grants),
                    enrolled=enrolled, satisfied=satisfied or not settings.totp_required,
                    qa_off=not settings.totp_required)


def _result(conn, tokens: Tokens, user_id) -> AuthResult:
    return AuthResult(access_token=tokens.access_token, access_token_expires_at=tokens.access_token_expires_at,
                      refresh_token=tokens.refresh_token, refresh_token_expires_at=tokens.refresh_token_expires_at,
                      me=build_me(conn, user_id, tokens.session_id))


@router.post("/otp/request", status_code=202, response_model=OtpRequested)
def request_otp(body: OtpRequestIn, request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Sends a 6-digit login code to a mobile number (SMS, WhatsApp fallback). Always sent, and the same
    response, whether or not it has an account. 403 mobile_login_off while mobile login is off."""
    otp.require_mobile_login()
    otp.request_code(conn, Identifier("phone", body.phone), client_ip(request), body.language)
    return OtpRequested(expires_in_seconds=settings.otp_ttl_seconds, resend_after_seconds=30)


DeviceId = Header(default=None, max_length=100, description="The client's random device id (web: httpOnly cookie "
                  "kept by the BFF; mobile: secure store). Used only for \"New device logged in\" notices.")


def _user_agent(request: Request) -> str | None:
    """The browser's User-Agent (the web/admin BFF forwards it as X-Client-User-Agent; the app calls us itself). Only
    used to name the device in a "new login" email; never stored or logged."""
    return request.headers.get("x-client-user-agent") or request.headers.get("user-agent")


def _start(conn: psycopg.Connection, user: dict, client: str, device_id: str | None = None,
           user_agent: str | None = None) -> AuthResult:
    """The one place a session starts (code or password): blocked accounts, admin access, audit. Privileged
    roles still need TOTP in the session before they count."""
    if not user["active"]:
        raise ApiError(403, "forbidden", "Account disabled")
    privileged = user_is_privileged(conn, user["id"])
    if client == "admin" and not privileged:
        raise ApiError(403, "forbidden", "This account has no admin access")
    # The same device logging in again replaces its earlier session (migration 088).
    device_hash = keyed_hash(f"{user['id']}:{device_id}") if device_id and devices.DEVICE_ID.match(device_id) else None
    tokens = create_session(conn, user["id"], client, privileged=privileged, device_hash=device_hash)
    conn.execute("UPDATE users SET last_login_at = now() WHERE id = %s", (user["id"],))
    audit(conn, user["id"], "auth.login", "auth_session", str(tokens.session_id), {"client": client})
    devices.note_login(conn, user["id"], device_id, client, tokens.session_id, user_agent)
    return _result(conn, tokens, user["id"])


def _accept_terms(conn: psycopg.Connection, user_id) -> None:
    conn.execute("""UPDATE users SET terms_version = %s, terms_accepted_at = now(), privacy_version = %s,
                        privacy_accepted_at = now() WHERE id = %s""",
                 (settings.terms_version, settings.privacy_notice_version, user_id))
    audit(conn, user_id, "account.terms_accepted", "user", str(user_id), {"terms_version": settings.terms_version})


def _password_for_email(email: str | None, password: str | None) -> None:
    if email and not password:
        raise ApiError(422, "password_required")


def _name(raw: str) -> str:
    name = " ".join(raw.split())
    if len(name) < 2:
        raise ApiError(422, "validation_failed", "Give your name")
    return name


@router.post("/otp/verify", response_model=VerifyResult)
def verify_otp(body: OtpVerifyIn, request: Request, x_device_id: str | None = DeviceId,
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Checks the mobile code. A number with an account logs in. One without gets a signup token to finish
    creating the account, unless `profile` came with it (sign-up and guest forms), which creates the account
    now. A new account needs `accept_terms: true` (the code stays valid until then). 403 mobile_login_off while
    mobile login is off, and always for client "admin" (the admin console signs in by email only)."""
    otp.require_mobile_login(body.client)
    ip, ident = client_ip(request), Identifier("phone", body.phone)
    if body.profile and body.profile.purpose == "signup":
        _password_for_email(body.profile.email, body.profile.password)
    user = accounts.find_user(conn, ident)
    creating = user is None and body.profile is not None
    needs_terms = creating or (user is not None and user["terms_accepted_at"] is None)
    if needs_terms and not body.accept_terms:
        otp.verify_code(conn, ident, body.code, ip, consume=False)  # proves the code first: no enumeration
        raise ApiError(422, "terms_not_accepted")
    otp.verify_code(conn, ident, body.code, ip)

    if user is None and not creating:
        token, expires = accounts.issue_ticket(conn, ident.value)
        return VerifyResult(status="finish_account", signup=SignupPending(
            signup_token=token, expires_at=expires, needs=["name"]))
    pw = body.profile.password if body.profile and body.profile.purpose == "signup" else None
    if creating:
        user = accounts.create_account(conn, phone=ident.value, name=_name(body.profile.name), language=body.language,
                                       via=body.profile.purpose)
        accounts.fill_profile(conn, user, name=None, email=body.profile.email, ip=ip, password=pw)
    else:
        if user["terms_accepted_at"] is None:
            _accept_terms(conn, user["id"])
        if body.profile:
            accounts.fill_profile(conn, user, name=_name(body.profile.name), email=body.profile.email, ip=ip,
                                  password=pw)
    return VerifyResult(status="logged_in", auth=_start(conn, user, body.client, x_device_id, _user_agent(request)))


@router.post("/signup/finish", response_model=AuthResult)
def finish_signup(body: FinishIn, request: Request, x_device_id: str | None = DeviceId,
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Finish creating your account after a verified mobile code: a name, and optionally an email with a
    password (owners give both). The email gets a code + link, or a "you already have an account" email.
    403 mobile_login_off while mobile login is off."""
    otp.require_mobile_login(body.client)
    if not body.accept_terms:
        raise ApiError(422, "terms_not_accepted")
    _password_for_email(body.email, body.password)
    ip, name = client_ip(request), _name(body.name)
    ticket = accounts.peek_ticket(conn, body.signup_token)
    accounts.use_ticket(conn, ticket)
    user = accounts.find_user(conn, ticket.ident)
    if user is None:
        user = accounts.create_account(conn, phone=ticket.ident.value, name=name, language=body.language,
                                       via="finish")
    elif user["terms_accepted_at"] is None:  # created meanwhile: log into that account
        _accept_terms(conn, user["id"])
    accounts.fill_profile(conn, user, name=name, email=body.email, ip=ip, password=body.password)
    return _start(conn, user, body.client, x_device_id, _user_agent(request))


@router.get("/options", response_model=AuthOptions)
def auth_options():
    """Which ways in the apps should show (public, no data): email + password always; mobile login, mobile
    sign-up and SMS codes only while `mobile_login` is true."""
    return AuthOptions(mobile_login=settings.mobile_login_enabled)


@router.post("/signup", response_model=SignupResult)
def sign_up(body: SignupIn, request: Request, x_device_id: str | None = DeviceId,
            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Sign up with name, email, password and mobile (a contact; never used to log in or verified here). A new
    account is logged in at once (`signed_in`) and gets a verify link by email; until it is opened the person
    can browse but not Request to book, Schedule visit or publish a listing (403 email_not_verified). An email
    that already has an account answers `check_email`, logs nobody in and emails that address "You already have
    an account" with a reset-password link. Rate limited per IP and per email."""
    if not body.accept_terms:
        raise ApiError(422, "terms_not_accepted")
    turnstile.check_auth(body.turnstile_token, client_ip(request), body.client)
    business = " ".join(body.business_name.split()) if body.business_name else None
    user = accounts.sign_up(conn, name=_name(body.name), email=body.email, phone=body.phone, password=body.password,
                            language=body.language, business_name=business or None, ip=client_ip(request))
    if user is None:
        return SignupResult(status="check_email")
    return SignupResult(status="signed_in", auth=_start(conn, user, body.client, x_device_id, _user_agent(request)))


@router.post("/email/resend", status_code=202, response_model=Done)
def resend_verify_link(request: Request, user: CurrentUser = Depends(require_authenticated),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"Resend link": a new verify link (and code) to your unverified email; older ones stop working. 3 per 15
    minutes (429 rate_limited). Nothing is sent once the email is verified."""
    accounts.resend_verify_link(conn, user.id, client_ip(request), user.session_id)
    return Done(status="sent")


@router.post("/email/verify-link", response_model=LinkResult)
def verify_email_link(body: LinkIn, request: Request,
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The link in a "verify your email" message. One use, 24 hours. No login needed: the link itself proves
    the person reads that inbox."""
    row = otp.use_link(conn, body.token, client_ip(request))
    accounts.confirm_email(conn, row["user_id"], row["email"], via="link", keep_session=row["session_id"])
    return LinkResult(status="verified")


@router.post("/password/login", response_model=AuthResult)
def password_login(body: PasswordLoginIn, request: Request, x_device_id: str | None = DeviceId,
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Email + password (verified or not yet), or mobile + password while mobile login is on (403
    mobile_login_off otherwise, and always from the admin console). Anything wrong is the same 401 `login_failed`
    ("Mobile number or password is incorrect" / "Email or password is incorrect") with the same timing.
    Rate-limited per IP and per number/email; after 5 failures, a 15-minute cool-down (no permanent lockout).
    No SMS is sent. Platform and authority roles still need TOTP afterwards."""
    if body.phone is not None:
        otp.require_mobile_login(body.client)
    turnstile.check_auth(body.turnstile_token, client_ip(request), body.client)
    user = accounts.login_with_password(conn, body.ident, body.password, client_ip(request))
    return _start(conn, user, body.client, x_device_id, _user_agent(request))


@router.post("/password/forgot", status_code=202, response_model=Done)
def forgot_password(body: ForgotIn, request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Always the same answer. Email: a link (single use, 30 minutes) goes only to the email of an account
    (opening it also verifies that email). Mobile (only while mobile login is on, else 403 mobile_login_off): a
    6-digit reset code goes only to the verified mobile of an account; then POST /auth/password/reset-code."""
    if body.phone is not None:
        otp.require_mobile_login()
    if body.email:
        accounts.start_password_reset(conn, body.email, client_ip(request))
    else:
        accounts.start_phone_reset(conn, body.phone, client_ip(request), body.language)
    return Done(status="sent")


@router.post("/password/reset", response_model=Done)
def reset_password(body: ResetIn, request: Request, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Sets a new password from a reset link. Every session ends; the person is told by email and SMS."""
    accounts.use_password_reset(conn, body.token, body.password, client_ip(request))
    return Done(status="reset")


@router.post("/password/reset-code", response_model=AuthResult)
def reset_password_with_code(body: ResetCodeIn, request: Request, x_device_id: str | None = DeviceId,
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"Forgot password" on the Mobile tab: the reset code + a new password. Every other session ends and the
    person is told; this device is logged in. 403 mobile_login_off while mobile login is off."""
    otp.require_mobile_login(body.client)
    user = accounts.use_phone_reset(conn, body.phone, body.code, body.password, client_ip(request))
    return _start(conn, user, body.client, x_device_id, _user_agent(request))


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


@router.post("/logout/refresh-token", response_model=LogoutResult)
def logout_with_refresh_token(body: RefreshIn, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Log out when the access token has already expired: the refresh token alone ends its session on the
    server. Same answer whether or not the token was known (nothing to learn from it)."""
    revoke_by_refresh(conn, body.refresh_token)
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


# Wrong second-factor codes per PERSON, across sessions (ASVS 2.2.1): logging in again must not buy fresh
# guesses. 5 per session ends that session; 10 per person in an hour ends all their sessions and refuses
# further attempts until the hour has passed.
TOTP_FAILURES_PER_USER = (10, 3600)


def _totp_allowed(conn: psycopg.Connection, user: CurrentUser) -> None:
    max_failures, window = TOTP_FAILURES_PER_USER
    if ratelimit.count(conn, "totp_failure_user", str(user.id), window) >= max_failures:
        raise ApiError(429, "rate_limited", retry_after=window)


def _totp_failure(conn: psycopg.Connection, user: CurrentUser) -> None:
    row = conn.execute("""UPDATE auth_sessions SET totp_failures = totp_failures + 1 WHERE id = %s
                          RETURNING totp_failures""", (user.session_id,)).fetchone()
    ratelimit.record(conn, "totp_failure_user", str(user.id))
    max_failures, window = TOTP_FAILURES_PER_USER
    if ratelimit.count(conn, "totp_failure_user", str(user.id), window) >= max_failures:
        ended = revoke_user_sessions(conn, user.id, "totp_failures_user")
        audit(conn, user.id, "auth.totp_lockout_user", "user", str(user.id), {"sessions_ended": ended})
    elif row["totp_failures"] >= 5:
        revoke_session(conn, user.session_id, "totp_failures")
        audit(conn, user.id, "auth.totp_lockout", "auth_session", str(user.session_id))
    conn.commit()
    security_event("totp_invalid", user_id=user.id, client=user.client, session_failures=row["totp_failures"])
    raise ApiError(401, "totp_invalid")


@router.post("/totp/confirm", response_model=TotpConfirmed)
def totp_confirm(body: TotpCodeIn, user: CurrentUser = Depends(require_authenticated),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirms enrolment with a first code; marks this session verified; returns recovery codes."""
    _totp_allowed(conn, user)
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
    _totp_allowed(conn, user)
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


@router.post("/totp/disable", response_model=MfaState)
def totp_disable(body: TotpCodeIn, user: CurrentUser = Depends(require_authenticated),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Removes the authenticator app (owners, wardens and staff only; platform and authority roles must keep
    it). Needs a current code, in a session where TOTP was verified. Every other session ends."""
    if user.is_privileged:
        raise ApiError(409, "totp_required_for_role")
    if not totp.is_enrolled(conn, user.id):
        raise ApiError(409, "totp_not_enrolled")
    if not user.mfa_satisfied:
        raise ApiError(403, "totp_required")
    _totp_allowed(conn, user)
    if not totp.check_code(conn, user.id, body.code, require_confirmed=True):
        _totp_failure(conn, user)
    conn.execute("DELETE FROM totp_recovery_codes WHERE user_id = %s", (user.id,))
    conn.execute("DELETE FROM user_totp WHERE user_id = %s", (user.id,))
    ended = revoke_user_sessions(conn, user.id, "totp_removed", except_session=user.session_id)
    audit(conn, user.id, "auth.totp_removed", "user", str(user.id), {"sessions_ended": ended})
    return build_me(conn, user.id, user.session_id).mfa
