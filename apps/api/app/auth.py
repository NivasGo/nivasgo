"""Authentication and authorization for every route (docs/adr/0013, docs/adr/0029).

- `current_user`: validates the JWT access token, its session (not revoked/expired, idle timeout for
  privileged users) and loads the user's active role grants. Revocations take effect immediately
  because grants and sessions are read from the database on every request.
- `require(permission)`: the user must hold a grant whose role has `permission` (app/permissions.py).
  Platform and authority roles only count once TOTP was verified in this session (else 403
  totp_required); operator roles too once the person added an authenticator. For operator scope it
  resolves the active operator: the only one the user has, or the X-Operator-Id header. A resource
  named in the path (property_id, stay_id, booking_id, ...) that belongs to another scope is a 404,
  checked here before the handler runs.
- `load_property` / `load_stay`: operator scoping inside handlers. Another operator's data is a 404.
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
from app.permissions import ALL_PERMISSIONS, AUTHORITY, OPERATOR, PLATFORM, ROLES, SELF, is_privileged, roles_in_scope
from app.security.events import security_event
from app.security.tokens import decode_access_token

# Role classes, derived from the role table (app/permissions.py). Used to validate grants and for TOTP,
# never to decide what an endpoint allows: that is the permission's job.
OPERATOR_ROLES = roles_in_scope(OPERATOR)
PLATFORM_ROLES = roles_in_scope(PLATFORM)
PRIVILEGED_ROLES = tuple(r for r in ROLES if is_privileged(r))  # TOTP + idle timeout
ALL_ROLES = tuple(ROLES)
# When one permission is held through several kinds of grant (team.manage: platform_admin and owner),
# the broadest scope acts.
_SCOPE_ORDER = (PLATFORM, AUTHORITY, OPERATOR, SELF)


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
    # Set by require(): the permission checked, the scope it acts in (self / operator / authority /
    # platform), the operators or authority organisations it covers, and the role used (for audit logs
    # only: decisions use the permission and the scope, never the role name).
    permission: str | None = None
    scope: str | None = None
    role: str | None = None
    operator_id: UUID | None = None
    operator_ids: frozenset[UUID] = field(default_factory=frozenset)
    org_ids: frozenset[UUID] = field(default_factory=frozenset)

    @property
    def is_privileged(self) -> bool:
        return any(is_privileged(g.role) for g in self.grants)

    def needs_totp(self, role: str) -> bool:
        return needs_totp(role, self.totp_enrolled)

    def usable_grants(self, permission: str) -> list[Grant]:
        """Grants whose role has `permission` and that count in this session (TOTP where needed)."""
        return [g for g in self.grants if permission in ROLES[g.role].permissions
                and (not self.needs_totp(g.role) or self.mfa_satisfied)]

    def can(self, permission: str, *, operator_id: UUID | None = None) -> bool:
        """Whether the user may use `permission` now; with `operator_id`, for that operator (or platform-wide)."""
        grants = self.usable_grants(permission)
        if operator_id is None:
            return bool(grants)
        return any(g.operator_id == operator_id or ROLES[g.role].scope == PLATFORM for g in grants)

    def holds(self, permission: str) -> bool:
        """Whether any grant has `permission`, TOTP aside (e.g. "already runs a PG")."""
        return any(permission in ROLES[g.role].permissions for g in self.grants)


def needs_totp(role: str, totp_enrolled: bool) -> bool:
    """Platform roles and authority_user always; operator roles once the person has an authenticator. Never
    when TOTP_REQUIRED=false (local and QA only; production refuses to start with it)."""
    if not settings.totp_required:
        return False
    return ROLES[role].totp_always or (totp_enrolled and ROLES[role].scope == OPERATOR)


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


def require(permission: str):
    """Route dependency: the caller must hold `permission`; a resource named in the path must be in their scope."""
    if permission not in ALL_PERMISSIONS:
        raise ValueError(f"unknown permission {permission!r}")

    def checker(request: Request, user: CurrentUser = Depends(current_user),
                x_operator_id: UUID | None = Header(default=None, description="Active operator, when the user "
                                                    "works for more than one"),
                conn: psycopg.Connection = Depends(get_conn, scope="function")) -> CurrentUser:
        acting = authorize(user, permission, x_operator_id)
        check_path_scope(conn, acting, request.path_params)
        return acting

    checker.permission = permission  # read by the access sweep (tests/test_access_sweep.py)
    return checker


def authorize(user: CurrentUser, permission: str, x_operator_id: UUID | None = None) -> CurrentUser:
    """Resolve the grants that give `permission`, the scope they act in and what it covers. Raises 403."""
    held = [g for g in user.grants if permission in ROLES[g.role].permissions]
    usable = user.usable_grants(permission)
    if not usable:
        raise ApiError(403, "totp_required" if held else "forbidden")
    scope = next(s for s in _SCOPE_ORDER if any(ROLES[g.role].scope == s for g in usable))
    in_scope = [g for g in usable if ROLES[g.role].scope == scope]
    operator_ids = frozenset(g.operator_id for g in in_scope if g.operator_id is not None)
    org_ids = frozenset(g.authority_org_id for g in in_scope if g.authority_org_id is not None)
    active = None
    if x_operator_id is not None and scope == OPERATOR:
        if x_operator_id not in operator_ids:
            raise ApiError(403, "forbidden", "Not a member of that operator")
        active = x_operator_id
    elif len(operator_ids) == 1:
        active = next(iter(operator_ids))
    return replace(user, permission=permission, scope=scope, role=in_scope[0].role, operator_id=active,
                   operator_ids=operator_ids, org_ids=org_ids)


@dataclass(frozen=True)
class ScopedParam:
    sql: str            # returns who owns the id (operator, user or authority org), one column (or a list of them)
    not_found: str      # the error code the handler itself answers with
    entity: str
    id_type: type = UUID


_STAY_OPERATOR = """SELECT p.operator_id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
                    JOIN properties p ON p.id = r.property_id WHERE s.id = %s"""
_ENTRY_OPERATOR = """SELECT p.operator_id FROM ledger_entries e JOIN stays s ON s.id = e.stay_id
                     JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
                     JOIN properties p ON p.id = r.property_id WHERE e.id = %s"""
# A path parameter naming a resource, per scope kind: who owns it. Platform scope covers everything.
SCOPED_PARAMS: dict[tuple[str, str], ScopedParam] = {
    (OPERATOR, "property_id"): ScopedParam("SELECT operator_id FROM properties WHERE id = %s",
                                           "property_not_found", "property"),
    (OPERATOR, "stay_id"): ScopedParam(_STAY_OPERATOR, "stay_not_found", "stay"),
    (OPERATOR, "room_id"): ScopedParam(
        "SELECT p.operator_id FROM rooms r JOIN properties p ON p.id = r.property_id WHERE r.id = %s",
        "room_not_found", "room"),
    (OPERATOR, "bed_id"): ScopedParam(
        """SELECT p.operator_id FROM beds b JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
           WHERE b.id = %s""", "bed_not_found", "bed"),
    (OPERATOR, "booking_id"): ScopedParam(
        "SELECT p.operator_id FROM bookings x JOIN properties p ON p.id = x.property_id WHERE x.id = %s",
        "request_not_found", "booking"),
    (OPERATOR, "visit_id"): ScopedParam(
        "SELECT p.operator_id FROM visits x JOIN properties p ON p.id = x.property_id WHERE x.id = %s",
        "request_not_found", "visit"),
    (OPERATOR, "entry_id"): ScopedParam(_ENTRY_OPERATOR, "ledger_entry_not_found", "ledger_entry", int),
    (OPERATOR, "invoice_id"): ScopedParam("SELECT operator_id FROM subscription_invoices WHERE id = %s",
                                          "invoice_not_found", "subscription_invoice"),
    (OPERATOR, "book_entry_id"): ScopedParam("SELECT operator_id FROM book_entries WHERE id = %s",
                                             "book_entry_not_found", "book_entry"),
    (OPERATOR, "category_id"): ScopedParam("SELECT operator_id FROM book_categories WHERE id = %s",
                                           "book_category_not_found", "book_category"),
    (OPERATOR, "recurring_id"): ScopedParam("SELECT operator_id FROM book_recurring WHERE id = %s",
                                            "book_recurring_not_found", "book_recurring"),
    (OPERATOR, "account_change_id"): ScopedParam("SELECT operator_id FROM payment_account_changes WHERE id = %s",
                                                 "account_change_not_found", "payment_account_change"),
    (OPERATOR, "bill_id"): ScopedParam("SELECT operator_id FROM book_bills WHERE id = %s", "book_bill_not_found",
                                      "book_bill"),
    (OPERATOR, "staff_member_id"): ScopedParam("SELECT operator_id FROM staff_members WHERE id = %s",
                                               "staff_member_not_found", "staff_member"),
    (OPERATOR, "claim_id"): ScopedParam("SELECT operator_id FROM expense_claims WHERE id = %s",
                                        "expense_claim_not_found", "expense_claim"),
    (OPERATOR, "photo_id"): ScopedParam(
        "SELECT p.operator_id FROM photos x JOIN properties p ON p.id = x.property_id WHERE x.id = %s",
        "photo_not_found", "photo"),
    (OPERATOR, "review_id"): ScopedParam(
        "SELECT p.operator_id FROM reviews x JOIN properties p ON p.id = x.property_id WHERE x.id = %s",
        "review_not_found", "review"),
    (OPERATOR, "challenge_id"): ScopedParam("SELECT operator_id FROM consent_challenges WHERE id = %s",
                                            "consent_not_found", "consent_challenge"),
    (OPERATOR, "invite_id"): ScopedParam("SELECT operator_id FROM invites WHERE id = %s", "invite_not_found",
                                         "invite"),
    (OPERATOR, "grant_id"): ScopedParam("SELECT operator_id FROM role_grants WHERE id = %s", "not_found",
                                        "role_grant"),
    (OPERATOR, "task_id"): ScopedParam(
        "SELECT p.operator_id FROM tasks x JOIN properties p ON p.id = x.property_id WHERE x.id = %s",
        "task_not_found", "task"),
    (OPERATOR, "complaint_id"): ScopedParam(
        "SELECT p.operator_id FROM complaints x JOIN properties p ON p.id = x.property_id WHERE x.id = %s",
        "complaint_not_found", "complaint"),
    (SELF, "booking_id"): ScopedParam("SELECT tenant_user_id FROM bookings WHERE id = %s", "request_not_found",
                                      "booking"),
    (SELF, "visit_id"): ScopedParam("SELECT tenant_user_id FROM visits WHERE id = %s", "request_not_found",
                                    "visit"),
    (SELF, "review_id"): ScopedParam("SELECT author_user_id FROM reviews WHERE id = %s", "review_not_found",
                                     "review"),
    (SELF, "entry_id"): ScopedParam("SELECT user_id FROM room_waitlist WHERE id = %s", "not_found",
                                    "waitlist_entry"),
    (SELF, "place_id"): ScopedParam("SELECT user_id FROM saved_places WHERE id = %s", "not_found",
                                    "saved_place"),
    # A resident's complaint: the accounts the resident on that stay belongs to (ADR 0036 §8, resident_accounts).
    (SELF, "complaint_id"): ScopedParam(
        """SELECT array(SELECT ra.user_id FROM resident_accounts ra WHERE ra.resident_id = s.resident_id)
           FROM complaints x JOIN stays s ON s.id = x.stay_id WHERE x.id = %s""", "complaint_not_found", "complaint"),
    (AUTHORITY, "request_id"): ScopedParam("SELECT org_id FROM authority_requests WHERE id = %s",
                                           "authority_request_not_found", "authority_request"),
}


def check_path_scope(conn: psycopg.Connection, user: CurrentUser, path_params: dict) -> None:
    """404 when a resource named in the path exists but is outside the caller's scope. Missing or malformed ids
    are left to the handler (its own 404) and to validation (422)."""
    for name, raw in path_params.items():
        if (user.scope, name) not in SCOPED_PARAMS:
            continue
        rule = SCOPED_PARAMS[(user.scope, name)]  # the SQL is ours: picked from the table by the key
        try:
            value = rule.id_type(raw)
        except (TypeError, ValueError):
            continue
        row = conn.execute(rule.sql, (value,)).fetchone()
        if row is None:
            continue
        owner = next(iter(row.values())) if isinstance(row, dict) else row[0]
        owners = owner if isinstance(owner, list) else [owner]
        allowed = {OPERATOR: user.operator_ids, AUTHORITY: user.org_ids, SELF: {user.id}}[user.scope]
        if not any(o in allowed for o in owners):
            if user.scope == AUTHORITY:
                security_event("authority_access_denied", user_id=user.id, reason="other_organisation")
            elif user.scope == OPERATOR:
                security_event("operator_access_denied", user_id=user.id, role=user.role, entity=rule.entity)
            raise ApiError(404, rule.not_found)


def active_operator(user: CurrentUser) -> UUID:
    """The operator an operator-wide endpoint acts on (create property, billing, pending rent).
    Property-scoped endpoints don't need this: the property identifies the operator."""
    if user.operator_id is None:
        raise ApiError(422, "validation_failed", "Send X-Operator-Id: you work for more than one operator")
    return user.operator_id


def require_authenticated(user: CurrentUser = Depends(current_user)) -> CurrentUser:
    return user


def _can_see_operator(user: CurrentUser, operator_id: UUID) -> bool:
    return user.scope == PLATFORM or operator_id in user.operator_ids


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
