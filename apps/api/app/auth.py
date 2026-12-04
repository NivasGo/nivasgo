"""Authentication and authorization for every route (docs/adr/0013).

- `current_user`: validates the JWT access token, its session (not revoked/expired, idle timeout for
  privileged users) and loads the user's active role grants. Revocations take effect immediately
  because grants and sessions are read from the database on every request.
- `require(*roles)`: the user must hold one of `roles`. Platform roles and authority_user only count
  once TOTP was verified in this session (else 403 totp_required). For operator roles it resolves
  the active operator: the only one the user has, or the X-Operator-Id header.
- `load_property` / `load_stay`: operator scoping. Another operator's data is a 404, never a 403.
"""
import ipaddress
import secrets
from dataclasses import dataclass, field, replace
from uuid import UUID

import psycopg
from fastapi import Depends, Header, Request
from fastapi.security import HTTPAuthorizationCredentials, HTTPBearer
from psycopg.types.json import Jsonb

from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.security.events import security_event
from app.security.tokens import decode_access_token

TENANT = "tenant"
OPERATOR_ROLES = ("owner", "warden", "staff")
PLATFORM_ROLES = ("platform_admin", "support", "finance", "moderator")
PRIVILEGED_ROLES = (*PLATFORM_ROLES, "authority_user")  # TOTP + idle timeout
ALL_ROLES = (TENANT, *OPERATOR_ROLES, *PRIVILEGED_ROLES)

# Who may do what. Staff (cooks, cleaners) never see resident personal data.
OPS = ("owner", "warden")
ANY_OPERATOR_USER = ("owner", "warden", "staff")


@dataclass(frozen=True)
class Grant:
    id: UUID
    role: str
    operator_id: UUID | None
    authority_org_id: UUID | None


@dataclass(frozen=True)
class CurrentUser:
    id: UUID
    phone: str
    name: str | None
    language: str
    session_id: UUID
    client: str
    grants: tuple[Grant, ...]
    mfa_satisfied: bool
    # Owners, wardens and staff may add an authenticator app (optional); once they have, their operator
    # roles also count only after TOTP in the session, like platform roles.
    totp_enrolled: bool = False
    # Set by require(): the role used for this request and the operator scope it grants.
    role: str | None = None
    operator_id: UUID | None = None
    operator_ids: frozenset[UUID] = field(default_factory=frozenset)

    @property
    def is_privileged(self) -> bool:
        return any(g.role in PRIVILEGED_ROLES for g in self.grants)

    def needs_totp(self, role: str) -> bool:
        return needs_totp(role, self.totp_enrolled)


def needs_totp(role: str, totp_enrolled: bool) -> bool:
    """Platform roles and authority_user always; operator roles once the person has an authenticator. Never
    when TOTP_REQUIRED=false (local and QA only; production refuses to start with it)."""
    if not settings.totp_required:
        return False
    return role in PRIVILEGED_ROLES or (totp_enrolled and role in OPERATOR_ROLES)


def new_token() -> str:
    return secrets.token_urlsafe(32)


def load_grants(conn: psycopg.Connection, user_id: UUID) -> tuple[Grant, ...]:
    rows = conn.execute("""SELECT id, role::text AS role, operator_id, authority_org_id FROM role_grants
                           WHERE user_id = %s AND revoked_at IS NULL ORDER BY granted_at""", (user_id,)).fetchall()
    return tuple(Grant(**r) for r in rows)


def user_is_privileged(conn: psycopg.Connection, user_id: UUID) -> bool:
    return bool(conn.execute(
        "SELECT 1 FROM role_grants WHERE user_id = %s AND revoked_at IS NULL AND role::text = ANY(%s)",
        (user_id, list(PRIVILEGED_ROLES))).fetchone())


def _ip(value: str) -> ipaddress.IPv4Address | ipaddress.IPv6Address | None:
    try:
        return ipaddress.ip_address(value.strip())
    except ValueError:
        return None


def _trusted(addr: ipaddress.IPv4Address | ipaddress.IPv6Address | None) -> bool:
    return addr is not None and any(addr in net for net in settings.trusted_proxy_cidrs)


def client_ip(request: Request) -> str:
    """The visitor's IP, for rate limits and security events.

    X-Forwarded-For is believed only when the connection comes from TRUSTED_PROXY_CIDRS (our web/admin
    servers, the load balancer, Cloudflare). Then the hops are read from the right, skipping trusted proxies,
    and the first address that is not one of ours is the visitor. From anywhere else the header is ignored and
    the socket address is used, so a visitor cannot pick their own rate-limit bucket.
    """
    peer = request.client.host if request.client else "unknown"
    if not _trusted(_ip(peer)):
        return peer
    hops = [h.strip() for value in request.headers.getlist("x-forwarded-for") for h in value.split(",") if h.strip()]
    for hop in reversed(hops):
        addr = _ip(hop)
        if addr is None:
            return peer  # a malformed hop: don't guess
        if not _trusted(addr):
            return str(addr)
    return str(_ip(hops[0])) if hops else peer


bearer = HTTPBearer(auto_error=False, description="Access token from /v1/auth/otp/verify or /v1/auth/refresh")


def current_user(request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")) -> CurrentUser:
    if credentials is None or credentials.scheme.lower() != "bearer" or not credentials.credentials:
        raise ApiError(401, "unauthenticated")
    claims = decode_access_token(credentials.credentials)
    row = conn.execute(
        """SELECT u.id, u.phone, u.name, u.language, u.active, s.id AS session_id, s.client, s.revoked_at,
                  s.expires_at < now() AS expired, s.totp_verified_at,
                  extract(epoch FROM now() - s.last_activity_at) AS idle_seconds,
                  EXISTS (SELECT 1 FROM user_totp t WHERE t.user_id = u.id AND t.confirmed_at IS NOT NULL)
                      AS totp_enrolled
           FROM auth_sessions s JOIN users u ON u.id = s.user_id
           WHERE s.id = %s AND u.id = %s""", (claims["sid"], claims["sub"])).fetchone()
    if not row or not row["active"] or row["revoked_at"] or row["expired"]:
        raise ApiError(401, "unauthenticated")
    request.state.user_id = row["id"]  # for security events (app/errors.py)
    grants = load_grants(conn, row["id"])
    user = CurrentUser(id=row["id"], phone=row["phone"], name=row["name"], language=row["language"],
                       session_id=row["session_id"], client=row["client"], grants=grants,
                       mfa_satisfied=row["totp_verified_at"] is not None, totp_enrolled=row["totp_enrolled"])
    if user.is_privileged and row["idle_seconds"] > settings.privileged_idle_timeout_seconds:
        conn.execute("UPDATE auth_sessions SET revoked_at = now(), revoke_reason = 'idle_timeout' WHERE id = %s",
                     (row["session_id"],))
        conn.commit()
        raise ApiError(401, "session_idle_timeout")
    if row["idle_seconds"] > 60:  # activity marker, written at most once a minute
        conn.execute("UPDATE auth_sessions SET last_activity_at = now() WHERE id = %s", (row["session_id"],))
    return user


def require(*roles: str):
    unknown = set(roles) - set(ALL_ROLES)
    if unknown:
        raise ValueError(f"unknown roles {unknown}")

    def checker(user: CurrentUser = Depends(current_user),
                x_operator_id: UUID | None = Header(default=None, description="Active operator, when the user "
                                                    "works for more than one")) -> CurrentUser:
        return authorize(user, roles, x_operator_id)

    return checker


def authorize(user: CurrentUser, roles: tuple[str, ...], x_operator_id: UUID | None = None) -> CurrentUser:
    """Resolve which of `roles` the user acts as, and the operators that grants them. Raises 403."""
    matched = [g for g in user.grants if g.role in roles]
    usable = [g for g in matched if not user.needs_totp(g.role) or user.mfa_satisfied]
    if not usable:
        raise ApiError(403, "totp_required" if matched else "forbidden")
    role = next(r for r in roles if any(g.role == r for g in usable))
    operator_ids = frozenset(g.operator_id for g in usable if g.operator_id is not None)
    active = None
    if x_operator_id is not None:
        if x_operator_id not in operator_ids:
            raise ApiError(403, "forbidden", "Not a member of that operator")
        active = x_operator_id
    elif len(operator_ids) == 1:
        active = next(iter(operator_ids))
    return replace(user, role=role, operator_id=active, operator_ids=operator_ids)


def active_operator(user: CurrentUser) -> UUID:
    """The operator an operator-wide endpoint acts on (create property, billing, pending rent).
    Property-scoped endpoints don't need this: the property identifies the operator."""
    if user.operator_id is None:
        raise ApiError(422, "validation_failed", "Send X-Operator-Id: you work for more than one operator")
    return user.operator_id


def require_authenticated(user: CurrentUser = Depends(current_user)) -> CurrentUser:
    return user


def _can_see_operator(user: CurrentUser, operator_id: UUID) -> bool:
    return user.role == "platform_admin" or operator_id in user.operator_ids


def load_property(conn: psycopg.Connection, user: CurrentUser, property_id: UUID) -> dict:
    """Operator isolation: a user can only touch properties of operators they hold a grant for."""
    row = conn.execute("SELECT * FROM properties WHERE id = %s", (property_id,)).fetchone()
    if not row or not _can_see_operator(user, row["operator_id"]):
        if row:  # exists, but another operator's: a denial, shown as 404
            security_event("operator_access_denied", user_id=user.id, role=user.role, entity="property")
        raise ApiError(404, "property_not_found")
    return row


def load_stay(conn: psycopg.Connection, user: CurrentUser, stay_id: UUID) -> dict:
    row = conn.execute(
        """SELECT s.*, p.id AS property_id, p.operator_id
           FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id WHERE s.id = %s""",
        (stay_id,),
    ).fetchone()
    if not row or not _can_see_operator(user, row["operator_id"]):
        if row:
            security_event("operator_access_denied", user_id=user.id, role=user.role, entity="stay")
        raise ApiError(404, "stay_not_found")
    return row


def audit(conn: psycopg.Connection, user_id: UUID | None, action: str, entity: str,
          entity_id: str | None, detail: dict | None = None) -> None:
    conn.execute(
        "INSERT INTO audit_log (actor_id, action, entity, entity_id, detail) VALUES (%s,%s,%s,%s,%s)",
        (user_id, action, entity, entity_id, Jsonb(detail or {})),
    )
