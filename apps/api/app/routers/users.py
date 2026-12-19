"""The current user, notification preferences, push tokens and role grants."""
from datetime import datetime, time
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app import accounts
from app import authority as au
from app import permissions as perm
from app.auth import (
    OPERATOR_ROLES,
    PLATFORM_ROLES,
    PRIVILEGED_ROLES,
    CurrentUser,
    active_operator,
    audit,
    client_ip,
    current_user,
    require,
    require_authenticated,
)
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.languages import Language
from app.routers.auth import Me, OtpRequested, Phone, _OneIdentifier, build_me
from app.security import otp, ratelimit, reauth
from app.security.tokens import revoke_user_sessions

router = APIRouter(tags=["users"])

Channel = Literal["whatsapp", "sms_dlt", "email_ses", "push_expo"]
Category = Literal["bookings", "payments", "owner_ops", "reviews", "system", "marketing"]
Role = Literal["tenant", "owner", "warden", "staff", "platform_admin", "support", "finance", "moderator",
               "authority_user"]


@router.get("/me", response_model=Me)
def me(user: CurrentUser = Depends(require_authenticated),
       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return build_me(conn, user.id, user.session_id)


class ProfileIn(BaseModel):
    name: str | None = Field(default=None, min_length=2, max_length=80)
    language: Language | None = None


@router.patch("/me", response_model=Me)
def update_me(body: ProfileIn, user: CurrentUser = Depends(require_authenticated),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Your name (shown to owners only when you send a request) and language for messages."""
    name = " ".join(body.name.split()) if body.name else None
    conn.execute("UPDATE users SET name = coalesce(%s, name), language = coalesce(%s, language) WHERE id = %s",
                 (name, body.language, user.id))
    return build_me(conn, user.id, user.session_id)


# --- contact details: one verified mobile, at most one verified email --------------------------------

class ContactCodeIn(_OneIdentifier):
    """The new mobile number or email address."""

    password: str | None = Field(default=None, min_length=1, max_length=256,
                                 description="Adding an email to an account with no password: set one too")


class PasswordIn(BaseModel):
    password: str = Field(min_length=1, max_length=256, description="The new password (never logged)")
    current_password: str | None = Field(default=None, min_length=1, max_length=256,
                                         description="Confirms it's you in the same step (else a recent "
                                                     "POST /me/reauth is needed)")
    phone_code: str | None = Field(default=None, pattern=r"^\d{6}$",
                                   description="Instead of the current password: a code sent to your own mobile "
                                               "with POST /me/reauth/code")


class ReauthIn(BaseModel):
    """Exactly one: your password, or the code sent to your current mobile."""

    password: str | None = Field(default=None, min_length=1, max_length=256, description="Never logged")
    phone_code: str | None = Field(default=None, pattern=r"^\d{6}$")


class ReauthResult(BaseModel):
    reauth_until: datetime = Field(description="Sensitive changes are allowed from this session until then")


class ContactVerifyIn(_OneIdentifier):
    code: str = Field(pattern=r"^\d{6}$")


@router.post("/me/contact/code", status_code=202, response_model=OtpRequested)
def send_contact_code(body: ContactCodeIn, request: Request, user: CurrentUser = Depends(require_authenticated),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Add or change your mobile number or email: a code goes to a new mobile; a new email gets a verify link
    (no code). Nothing changes until it is verified. Same response whether or not someone else uses it.
    Changing the mobile, replacing a verified email, or setting your first password with a new email needs
    a recent "Confirm it's you" (403 reauth_required). A new mobile needs mobile login on (403 mobile_login_off)."""
    ident = body.ident
    if ident.kind == "email":
        accounts.keep_official_email(conn, user.id, ident.value)  # officers: before asking for a password
        u = conn.execute("""SELECT password_hash IS NOT NULL AS has_password, email_verified_at IS NOT NULL AS verified
                            FROM users WHERE id = %s""", (user.id,)).fetchone()
        if not u["has_password"] and not body.password:
            raise ApiError(422, "password_required")
        if u["verified"] or not u["has_password"]:  # replacing a verified email, or setting the first password
            reauth.require_recent(conn, user)
        if not u["has_password"]:
            accounts.set_password(conn, user.id, body.password, via="add_email", session_id=user.session_id,
                                  email_hint=ident.value)
        accounts.offer_email(conn, user.id, ident.value, client_ip(request), session_id=user.session_id)
    else:
        otp.require_mobile_login(user.client)  # a code to the new mobile is an SMS
        reauth.require_recent(conn, user)  # changing the mobile number
        otp.request_code(conn, ident, client_ip(request), user.language, purpose="contact", user_id=user.id,
                         session_id=user.session_id)
    return OtpRequested(expires_in_seconds=settings.otp_ttl_seconds, resend_after_seconds=30)


class ContactPhoneIn(BaseModel):
    phone: str = Phone


@router.post("/me/contact/phone", response_model=Me)
def edit_contact_phone(body: ContactPhoneIn, user: CurrentUser = Depends(require_authenticated),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """While mobile login is off: change your mobile number as a contact detail, without an SMS code. It is saved
    as not verified (it logs nobody in). Needs a recent "Confirm it's you" (403 reauth_required); your verified
    email is told. While mobile login is on, use POST /me/contact/code (403 phone_needs_code)."""
    if settings.mobile_login_enabled:
        raise ApiError(403, "phone_needs_code")
    reauth.require_recent(conn, user)
    accounts.edit_contact_phone(conn, user.id, body.phone)
    return build_me(conn, user.id, user.session_id)


@router.post("/me/contact/verify", response_model=Me)
def verify_contact(body: ContactVerifyIn, request: Request, user: CurrentUser = Depends(require_authenticated),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirms the new mobile number with its code (an email is verified by the link it gets, POST
    /auth/email/verify-link: 422 email_verify_by_link here). Needs a recent "Confirm it's you"; ends every other
    session, tells the old number and is audited. 409 if another account already has it."""
    ident = body.ident
    if ident.kind == "email":
        raise ApiError(422, "email_verify_by_link")
    otp.require_mobile_login(user.client)
    reauth.require_recent(conn, user)
    otp.verify_code(conn, ident, body.code, client_ip(request), purpose="contact", user_id=user.id)
    accounts.change_phone(conn, user.id, ident.value, keep_session=user.session_id)
    return build_me(conn, user.id, user.session_id)


@router.post("/me/password", response_model=Me)
def set_my_password(body: PasswordIn, request: Request, user: CurrentUser = Depends(require_authenticated),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Set your first password or change it. Confirm it's you in the same step (the current password, or a
    code sent to your own mobile with POST /me/reauth/code), or within the 10 minutes before with POST
    /me/reauth; otherwise 403 reauth_required. A change ends every other session; you are told by email and
    SMS; it is audited."""
    ratelimit.hit(conn, "password_change_user", str(user.id), (5, 15 * 60))
    if body.current_password or body.phone_code:
        reauth.confirm(conn, user, client_ip(request), password=body.current_password, phone_code=body.phone_code)
    else:
        reauth.require_recent(conn, user)
    accounts.set_password(conn, user.id, body.password, via="account", session_id=user.session_id)
    return build_me(conn, user.id, user.session_id)


@router.post("/me/password-prompt/dismiss", response_model=Me)
def dismiss_password_prompt(user: CurrentUser = Depends(require_authenticated),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"Not now" on "Set a password to log in faster": hidden for 7 days, then asked again."""
    accounts.dismiss_password_prompt(conn, user.id)
    return build_me(conn, user.id, user.session_id)


# --- "Confirm it's you" (step-up re-authentication, app/security/reauth.py) -----------------------

@router.post("/me/reauth/code", status_code=202, response_model=OtpRequested)
def send_reauth_code(request: Request, user: CurrentUser = Depends(require_authenticated),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A 6-digit code to the mobile number on your account (never another number), for "Confirm it's you"."""
    reauth.send_code(conn, user, client_ip(request))
    return OtpRequested(expires_in_seconds=settings.otp_ttl_seconds, resend_after_seconds=30)


@router.post("/me/reauth", response_model=ReauthResult)
def reauthenticate(body: ReauthIn, request: Request, user: CurrentUser = Depends(require_authenticated),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirm it's you with your password or the code from POST /me/reauth/code. For the next 10 minutes
    this session may change the mobile, the email or the password, or ask for erasure. Rate limited (5 per
    15 minutes) and audited; a wrong password is 401 password_incorrect, a wrong code 401 otp_invalid."""
    if (body.password is None) == (body.phone_code is None):
        raise ApiError(422, "validation_failed", "Send either password or phone_code")
    until = reauth.confirm(conn, user, client_ip(request), password=body.password, phone_code=body.phone_code)
    return ReauthResult(reauth_until=until)


# --- notification preferences ---------------------------------------------------------------------
class Preference(BaseModel):
    category: Category
    channel: Channel
    enabled: bool


class NotificationSettings(BaseModel):
    quiet_hours_enabled: bool
    quiet_hours_start: time = Field(description="IST")
    quiet_hours_end: time = Field(description="IST")
    preferences: list[Preference] = Field(description="Only categories/channels the user changed; "
                                          "everything else is on. Security messages (OTP) are always on.")


def _settings(conn, user_id) -> NotificationSettings:
    u = conn.execute("SELECT quiet_hours_enabled, quiet_hours_start, quiet_hours_end FROM users WHERE id = %s",
                     (user_id,)).fetchone()
    prefs = conn.execute("""SELECT category, channel::text AS channel, enabled FROM notification_preferences
                            WHERE user_id = %s ORDER BY category, channel""", (user_id,)).fetchall()
    return NotificationSettings(**u, preferences=prefs)


@router.get("/me/notification-settings", response_model=NotificationSettings)
def get_notification_settings(user: CurrentUser = Depends(current_user),
                              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return _settings(conn, user.id)


@router.put("/me/notification-settings", response_model=NotificationSettings)
def update_notification_settings(body: NotificationSettings, user: CurrentUser = Depends(current_user),
                                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    conn.execute("""UPDATE users SET quiet_hours_enabled = %s, quiet_hours_start = %s, quiet_hours_end = %s
                    WHERE id = %s""", (body.quiet_hours_enabled, body.quiet_hours_start, body.quiet_hours_end,
                                       user.id))
    for p in body.preferences:
        conn.execute("""INSERT INTO notification_preferences (user_id, category, channel, enabled)
                        VALUES (%s, %s, %s, %s) ON CONFLICT (user_id, category, channel)
                        DO UPDATE SET enabled = EXCLUDED.enabled""", (user.id, p.category, p.channel, p.enabled))
    return _settings(conn, user.id)


# --- push tokens ----------------------------------------------------------------------------------
FCM_TOKEN = r"^[A-Za-z0-9_:.-]{20,4096}$"  # the native FCM registration token the app gets from Firebase

class PushTokenIn(BaseModel):
    token: str = Field(pattern=FCM_TOKEN)
    platform: Literal["ios", "android"]


class PushTokenOut(BaseModel):
    id: UUID
    platform: Literal["ios", "android"]
    created_at: datetime


class PushTokenRef(BaseModel):
    token: str = Field(pattern=FCM_TOKEN)


class PushTokenRemoved(BaseModel):
    removed: bool


@router.post("/me/push-tokens", status_code=201, response_model=PushTokenOut)
def register_push_token(body: PushTokenIn, user: CurrentUser = Depends(current_user),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """This phone gets pushes for this session only (docs/adr/0024): when the session ends (logout, other
    sessions ended after a contact change, a revoked role), pushes stop. A token moves to whoever signs in
    on the phone last."""
    return conn.execute(
        """INSERT INTO push_tokens (user_id, token, platform, session_id) VALUES (%s, %s, %s, %s)
           ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, platform = EXCLUDED.platform,
                                            session_id = EXCLUDED.session_id, revoked_at = NULL
           RETURNING id, platform, created_at""", (user.id, body.token, body.platform, user.session_id)).fetchone()


@router.post("/me/push-tokens/unregister", response_model=PushTokenRemoved)
def unregister_push_token(body: PushTokenRef, user: CurrentUser = Depends(require_authenticated),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Stop pushes to this phone (logout, or notifications switched off on the phone)."""
    row = conn.execute("""UPDATE push_tokens SET revoked_at = now()
                          WHERE token = %s AND user_id = %s AND revoked_at IS NULL RETURNING id""",
                       (body.token, user.id)).fetchone()
    return {"removed": bool(row)}


# --- role grants ----------------------------------------------------------------------------------
class GrantIn(BaseModel):
    phone: str = Field(pattern=r"^\+91[6-9]\d{9}$", description="The person's phone; an account is created "
                       "if they have none (they accept the terms at first login)")
    role: Role
    operator_id: UUID | None = None
    authority_org_id: UUID | None = None
    verification_note: str | None = Field(
        default=None, max_length=300,
        description="authority_user only, required (5-300 characters): how the officer was verified, e.g. "
                    "'letter from SHO, ref ...'. Stored on the grant.")


class RoleGrant(BaseModel):
    id: UUID
    user_id: UUID
    role: Role
    operator_id: UUID | None
    authority_org_id: UUID | None
    granted_at: datetime
    revoked_at: datetime | None
    name: str | None = Field(default=None, description="The person's name, on team listings only")
    phone_last4: str | None = Field(default=None, description="Last 4 mobile digits, on team listings only")
    verification_note: str | None = Field(default=None, description="authority_user: how the officer was verified")


class RevokeIn(BaseModel):
    reason: str = Field(min_length=5)


GRANT_COLUMNS = ("id, user_id, role::text AS role, operator_id, authority_org_id, granted_at, revoked_at, "
                 "verification_note")


def _may_manage(user: CurrentUser, role: str, operator_id: UUID | None) -> bool:
    """Platform scope (platform_admin, TOTP-verified): any grant. Operator scope (owner): warden/staff for an
    operator they own."""
    if user.scope == perm.PLATFORM:
        return True
    return user.scope == perm.OPERATOR and role in perm.OPERATOR_GRANTABLE and operator_id in user.operator_ids


def _account_by_phone(conn: psycopg.Connection, phone: str) -> dict | None:
    """The account a grant by mobile goes to: the one that proved the number. Unverified copies are only contact
    numbers anyone can type in (sign-up, POST /me/contact/phone): one is used only when it is the only account with
    that number; several and none verified is 409 phone_ambiguous (find them by email)."""
    rows = conn.execute("""SELECT id, name, phone, email, email_verified_at, phone_verified_at IS NOT NULL AS proven
                           FROM users WHERE phone = %s ORDER BY phone_verified_at IS NULL, created_at""",
                        (phone,)).fetchall()
    if not rows:
        return None
    if not rows[0]["proven"] and len(rows) > 1:
        raise ApiError(409, "phone_ambiguous")
    return rows[0]


@router.post("/role-grants", status_code=201, response_model=RoleGrant)
def create_role_grant(body: GrantIn, user: CurrentUser = Depends(require("team.manage")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Platform admins grant any role to an account found by its mobile. Owners add wardens and staff with an
    invite link instead (POST /team-invites, ADR 0036 §7): 409 team_invite_required."""
    if not _may_manage(user, body.role, body.operator_id):
        raise ApiError(403, "forbidden")
    if user.scope == perm.OPERATOR:
        raise ApiError(409, "team_invite_required")
    if (body.role in OPERATOR_ROLES) != (body.operator_id is not None) or \
            (perm.ROLES[body.role].scope == perm.AUTHORITY) != (body.authority_org_id is not None):
        raise ApiError(422, "grant_invalid")
    officer = perm.ROLES[body.role].scope == perm.AUTHORITY
    note = " ".join((body.verification_note or "").split()) or None
    if officer:
        # docs/adr/0023: an officer already has an account with a verified government email, and we record
        # how we verified them. The account is never created here for an officer.
        if not note or len(note) < 5:
            raise ApiError(422, "authority_verification_note_required")
        org = au.load_org(conn, body.authority_org_id)
        target = _account_by_phone(conn, body.phone)
        if not target or not target["email_verified_at"] or not au.is_government_email(target["email"]):
            raise ApiError(422, "authority_email_not_government")
    else:
        note = None
        target = _account_by_phone(conn, body.phone) or conn.execute(
            "INSERT INTO users (phone) VALUES (%s) RETURNING id", (body.phone,)).fetchone()
    # An officer is never also on the NivasGo team (the database refuses it too).
    clash = PLATFORM_ROLES if officer else (("authority_user",) if body.role in PLATFORM_ROLES else ())
    if clash and conn.execute(
            "SELECT 1 FROM role_grants WHERE user_id = %s AND revoked_at IS NULL AND role::text = ANY(%s)",
            (target["id"], list(clash))).fetchone():
        raise ApiError(409, "authority_role_conflict")
    row = conn.execute(
        f"""INSERT INTO role_grants (user_id, role, operator_id, authority_org_id, granted_by, verification_note)
            VALUES (%s, %s, %s, %s, %s, %s) RETURNING {GRANT_COLUMNS}""",
        (target["id"], body.role, body.operator_id, body.authority_org_id, user.id, note)).fetchone()
    audit(conn, user.id, "role_grant.create", "role_grant", str(row["id"]),
          {"user_id": str(target["id"]), "role": body.role, "operator_id": str(body.operator_id or ""),
           "authority_org_id": str(body.authority_org_id or "")} | ({"verification_note": note} if officer else {}))
    if officer:
        audit(conn, user.id, "authority.officer_grant", "authority_org", str(org["id"]),
              {"grant_id": str(row["id"]), "user_id": str(target["id"]), "verification_note": note})
        au.tell_other_admins(conn, user, "admin.authority_officer_added",
                             {"org": org["name"], "officer": target["name"] or f"••{target['phone'][-4:]}"},
                             dedupe=f"authority-officer:{row['id']}")
    return row


@router.post("/role-grants/{grant_id}/revoke", response_model=RoleGrant)
def revoke_role_grant(grant_id: UUID, body: RevokeIn, user: CurrentUser = Depends(require("team.manage")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    grant = conn.execute("SELECT * FROM role_grants WHERE id = %s AND revoked_at IS NULL", (grant_id,)).fetchone()
    if not grant or not _may_manage(user, str(grant["role"]), grant["operator_id"]):
        raise ApiError(404, "not_found")
    row = conn.execute(
        f"""UPDATE role_grants SET revoked_at = now(), revoked_by = %s, revoke_reason = %s WHERE id = %s
            RETURNING {GRANT_COLUMNS}""", (user.id, body.reason, grant_id)).fetchone()
    revoked_sessions = 0
    if str(grant["role"]) in PRIVILEGED_ROLES:
        # Losing a platform/authority role ends every session of that person immediately.
        revoked_sessions = revoke_user_sessions(conn, grant["user_id"], "privileged_grant_revoked")
    audit(conn, user.id, "role_grant.revoke", "role_grant", str(grant_id),
          {"user_id": str(grant["user_id"]), "role": str(grant["role"]), "reason": body.reason,
           "sessions_revoked": revoked_sessions})
    return row


@router.get("/role-grants", response_model=list[RoleGrant])
def list_role_grants(operator_id: UUID | None = None, user: CurrentUser = Depends(require("team.manage")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Active grants: an owner sees their operator's team; platform_admin can filter by operator."""
    if user.scope != perm.PLATFORM:
        operator_id = active_operator(user)
    return conn.execute(
        """SELECT g.id, g.user_id, g.role::text AS role, g.operator_id, g.authority_org_id, g.granted_at,
                  g.revoked_at, u.name, right(u.phone, 4) AS phone_last4
           FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.revoked_at IS NULL AND (%s::uuid IS NULL OR g.operator_id = %s) ORDER BY g.granted_at""",
        (operator_id, operator_id)).fetchall()
