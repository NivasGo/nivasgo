"""Bearer-token auth (v1). Tokens are stored only as SHA-256 hashes.
v2: swap for WhatsApp OTP login issuing short-lived JWTs; the role checks stay the same."""
import hashlib
import secrets
from dataclasses import dataclass
from uuid import UUID

import psycopg
from fastapi import Depends, Header, HTTPException

from app.db import get_conn


@dataclass(frozen=True)
class CurrentUser:
    id: UUID
    operator_id: UUID | None
    role: str
    name: str
    phone: str


def hash_token(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def new_token() -> str:
    return secrets.token_urlsafe(32)


def current_user(
    authorization: str = Header(default=""),
    conn: psycopg.Connection = Depends(get_conn),
) -> CurrentUser:
    scheme, _, token = authorization.partition(" ")
    if scheme.lower() != "bearer" or not token:
        raise HTTPException(401, "Missing bearer token")
    row = conn.execute(
        """SELECT u.id, u.operator_id, u.role::text AS role, u.name, u.phone
           FROM api_tokens t JOIN app_users u ON u.id = t.user_id
           WHERE t.token_sha256 = %s AND t.revoked_at IS NULL AND u.active""",
        (hash_token(token),),
    ).fetchone()
    if not row:
        raise HTTPException(401, "Invalid token")
    return CurrentUser(**row)


def require(*roles: str):
    def checker(user: CurrentUser = Depends(current_user)) -> CurrentUser:
        if user.role not in roles:
            raise HTTPException(403, f"Requires role: {', '.join(roles)}")
        return user
    return checker


# Who may do what. Staff (cooks, cleaners) never see resident personal data.
OPS = ("owner", "warden")
ANY_OPERATOR_USER = ("owner", "warden", "staff")


def load_property(conn: psycopg.Connection, user: CurrentUser, property_id: UUID) -> dict:
    """Tenant isolation: a user can only touch their own operator's properties."""
    row = conn.execute("SELECT * FROM properties WHERE id = %s", (property_id,)).fetchone()
    if not row or (user.role != "platform_admin" and row["operator_id"] != user.operator_id):
        raise HTTPException(404, "Property not found")
    return row


def load_stay(conn: psycopg.Connection, user: CurrentUser, stay_id: UUID) -> dict:
    row = conn.execute(
        """SELECT s.*, p.id AS property_id, p.operator_id
           FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id WHERE s.id = %s""",
        (stay_id,),
    ).fetchone()
    if not row or (user.role != "platform_admin" and row["operator_id"] != user.operator_id):
        raise HTTPException(404, "Stay not found")
    return row


def audit(conn: psycopg.Connection, user_id: UUID | None, action: str, entity: str,
          entity_id: str | None, detail: dict | None = None) -> None:
    from psycopg.types.json import Jsonb
    conn.execute(
        "INSERT INTO audit_log (actor_id, action, entity, entity_id, detail) VALUES (%s,%s,%s,%s,%s)",
        (user_id, action, entity, entity_id, Jsonb(detail or {})),
    )
