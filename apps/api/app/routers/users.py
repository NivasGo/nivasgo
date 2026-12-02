"""The current user, notification preferences, push tokens and role grants."""
from datetime import datetime, time
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from pydantic import BaseModel, Field

from app import accounts
from app.auth import (
    OPERATOR_ROLES,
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
from app.routers.auth import Me, OtpRequested, _OneIdentifier, build_me
from app.security import otp, passwords, ratelimit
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
    language: Literal["en", "te"] | None = None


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
    current_password: str | None = Field(default=None, min_length=1, max_length=256)
    phone_code: str | None = Field(default=None, pattern=r"^\d{6}$",
                                   description="Instead of the current password: a fresh code sent to your "
                                               "own mobile with POST /me/contact/code")


class ContactVerifyIn(_OneIdentifier):
    code: str = Field(pattern=r"^\d{6}$")


@router.post("/me/contact/code", status_code=202, response_model=OtpRequested)
def send_contact_code(body: ContactCodeIn, request: Request, user: CurrentUser = Depends(require_authenticated),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Add or change your mobile number or email: a code goes to the new one (an email also gets a verify
    link). Nothing changes until it is verified. Same response whether or not someone else uses it."""
    ident = body.ident
    if ident.kind == "email":
        has_password = conn.execute("SELECT password_hash IS NOT NULL AS p FROM users WHERE id = %s",
                                    (user.id,)).fetchone()["p"]
        if not has_password:
            if not body.password:
                raise ApiError(422, "password_required")
            accounts.set_password(conn, user.id, body.password, via="add_email", session_id=user.session_id,
                                  email_hint=ident.value)
        accounts.offer_email(conn, user.id, ident.value, client_ip(request))
    else:
        otp.request_code(conn, ident, client_ip(request), user.language, purpose="contact", user_id=user.id)
    return OtpRequested(expires_in_seconds=settings.otp_ttl_seconds, resend_after_seconds=30)


@router.post("/me/contact/verify", response_model=Me)
def verify_contact(body: ContactVerifyIn, request: Request, user: CurrentUser = Depends(require_authenticated),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirms the new mobile number or email with its code. The old one is told about the change, and
    the change is written to the audit log. 409 if another account already has it."""
    ident = body.ident
    otp.verify_code(conn, ident, body.code, client_ip(request), purpose="contact", user_id=user.id)
    if ident.kind == "email":
        accounts.confirm_email(conn, user.id, ident.value, via="code")
    else:
        accounts.change_phone(conn, user.id, ident.value)
    return build_me(conn, user.id, user.session_id)


@router.post("/me/password", response_model=Me)
def set_my_password(body: PasswordIn, request: Request, user: CurrentUser = Depends(require_authenticated),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Set a password (none yet: being logged in is enough) or change it (the current password, or a fresh
    code to your own mobile). Every other session ends; you are told by email and SMS; it is audited."""
    u = conn.execute("SELECT phone, password_hash FROM users WHERE id = %s", (user.id,)).fetchone()
    if u["password_hash"]:
        ratelimit.hit(conn, "password_change_user", str(user.id), (5, 15 * 60))
        if body.current_password:
            if not passwords.verify(u["password_hash"], body.current_password):
                raise ApiError(401, "password_incorrect")
        elif body.phone_code:
            otp.verify_code(conn, otp.Identifier("phone", u["phone"]), body.phone_code, client_ip(request),
                            purpose="contact", user_id=user.id)
        else:
            raise ApiError(422, "reauth_required")
    accounts.set_password(conn, user.id, body.password, via="account", session_id=user.session_id)
    return build_me(conn, user.id, user.session_id)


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
class PushTokenIn(BaseModel):
    token: str = Field(pattern=r"^Expo(nent)?PushToken\[.+\]$")
    platform: Literal["ios", "android"]


class PushTokenOut(BaseModel):
    id: UUID
    platform: Literal["ios", "android"]
    created_at: datetime


@router.post("/me/push-tokens", status_code=201, response_model=PushTokenOut)
def register_push_token(body: PushTokenIn, user: CurrentUser = Depends(current_user),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return conn.execute(
        """INSERT INTO push_tokens (user_id, token, platform) VALUES (%s, %s, %s)
           ON CONFLICT (token) DO UPDATE SET user_id = EXCLUDED.user_id, revoked_at = NULL
           RETURNING id, platform, created_at""", (user.id, body.token, body.platform)).fetchone()


# --- role grants ----------------------------------------------------------------------------------
class GrantIn(BaseModel):
    phone: str = Field(pattern=r"^\+91[6-9]\d{9}$", description="The person's phone; an account is created "
                       "if they have none (they accept the terms at first login)")
    role: Role
    operator_id: UUID | None = None
    authority_org_id: UUID | None = None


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


class RevokeIn(BaseModel):
    reason: str = Field(min_length=5)


GRANT_COLUMNS = "id, user_id, role::text AS role, operator_id, authority_org_id, granted_at, revoked_at"


def _may_manage(user: CurrentUser, role: str, operator_id: UUID | None) -> bool:
    """platform_admin (TOTP-verified): any grant. owner: warden/staff for their own operator."""
    if user.role == "platform_admin":
        return True
    return user.role == "owner" and role in ("warden", "staff") and operator_id in user.operator_ids


@router.post("/role-grants", status_code=201, response_model=RoleGrant)
def create_role_grant(body: GrantIn, user: CurrentUser = Depends(require("platform_admin", "owner")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    if not _may_manage(user, body.role, body.operator_id):
        raise ApiError(403, "forbidden")
    if (body.role in OPERATOR_ROLES) != (body.operator_id is not None) or \
            (body.role == "authority_user") != (body.authority_org_id is not None):
        raise ApiError(422, "grant_invalid")
    target = conn.execute("SELECT id FROM users WHERE phone = %s", (body.phone,)).fetchone() or conn.execute(
        "INSERT INTO users (phone) VALUES (%s) RETURNING id", (body.phone,)).fetchone()
    row = conn.execute(
        f"""INSERT INTO role_grants (user_id, role, operator_id, authority_org_id, granted_by)
            VALUES (%s, %s, %s, %s, %s) RETURNING {GRANT_COLUMNS}""",
        (target["id"], body.role, body.operator_id, body.authority_org_id, user.id)).fetchone()
    audit(conn, user.id, "role_grant.create", "role_grant", str(row["id"]),
          {"user_id": str(target["id"]), "role": body.role, "operator_id": str(body.operator_id or ""),
           "authority_org_id": str(body.authority_org_id or "")})
    return row


@router.post("/role-grants/{grant_id}/revoke", response_model=RoleGrant)
def revoke_role_grant(grant_id: UUID, body: RevokeIn, user: CurrentUser = Depends(require("platform_admin", "owner")),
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
def list_role_grants(operator_id: UUID | None = None, user: CurrentUser = Depends(require("platform_admin", "owner")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Active grants: an owner sees their operator's team; platform_admin can filter by operator."""
    if user.role != "platform_admin":
        operator_id = active_operator(user)
    return conn.execute(
        """SELECT g.id, g.user_id, g.role::text AS role, g.operator_id, g.authority_org_id, g.granted_at,
                  g.revoked_at, u.name, right(u.phone, 4) AS phone_last4
           FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.revoked_at IS NULL AND (%s::uuid IS NULL OR g.operator_id = %s) ORDER BY g.granted_at""",
        (operator_id, operator_id)).fetchall()
