"""Access tokens (JWT, HS256, 15 min) and sessions with rotating refresh tokens.

- JWT header carries `kid`. JWT_KEYS="new:secret2,old:secret1": the first key signs, all verify.
  Rotation: add a new key first, deploy, wait > access TTL, remove the old one (docs/runbooks).
- Refresh tokens are random 384-bit strings; only their SHA-256 is stored. Each use rotates the
  token. Presenting an already-used token means it was copied: the whole session (token family)
  is revoked and the event is audit-logged.
"""
import hashlib
import secrets
import time
from dataclasses import dataclass
from datetime import UTC, datetime, timedelta
from uuid import UUID

import jwt
import psycopg

from app.config import settings
from app.errors import ApiError

ALGORITHM = "HS256"
# A token re-presented within this many seconds of being rotated is a parallel-request race, not
# theft: refused without revoking the session. Later re-use revokes the whole family.
REUSE_GRACE_SECONDS = 10
CLIENTS = ("web", "admin", "mobile")


def _keys() -> list[tuple[str, str]]:
    pairs = []
    for item in settings.jwt_keys.split(","):
        kid, _, secret = item.strip().partition(":")
        if kid and secret:
            pairs.append((kid, secret))
    if not pairs:
        raise RuntimeError("JWT_KEYS is empty")
    return pairs


def issue_access_token(user_id: UUID, session_id: UUID, client: str) -> tuple[str, datetime]:
    kid, secret = _keys()[0]
    now = int(time.time())
    exp = now + settings.access_token_ttl_seconds
    token = jwt.encode({"sub": str(user_id), "sid": str(session_id), "aud": client, "iss": settings.jwt_issuer,
                        "iat": now, "exp": exp, "typ": "access"}, secret, algorithm=ALGORITHM, headers={"kid": kid})
    return token, datetime.fromtimestamp(exp, tz=UTC)


def decode_access_token(token: str) -> dict:
    try:
        kid = jwt.get_unverified_header(token).get("kid")
        secret = dict(_keys()).get(kid or "")
        if not secret:
            raise ApiError(401, "unauthenticated")
        claims = jwt.decode(token, secret, algorithms=[ALGORITHM], audience=list(CLIENTS),
                            issuer=settings.jwt_issuer, options={"require": ["exp", "sub", "sid", "aud"]})
    except jwt.ExpiredSignatureError as e:
        raise ApiError(401, "token_expired") from e
    except jwt.PyJWTError as e:
        raise ApiError(401, "unauthenticated") from e
    if claims.get("typ") != "access":
        raise ApiError(401, "unauthenticated")
    return claims


def hash_refresh(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


@dataclass(frozen=True)
class Tokens:
    session_id: UUID
    access_token: str
    access_token_expires_at: datetime
    refresh_token: str
    refresh_token_expires_at: datetime


def _new_refresh(conn: psycopg.Connection, session_id: UUID, expires_at: datetime) -> tuple[str, UUID]:
    token = "ngr_" + secrets.token_urlsafe(48)
    row = conn.execute("""INSERT INTO refresh_tokens (session_id, token_hash, expires_at)
                          VALUES (%s, %s, %s) RETURNING id""", (session_id, hash_refresh(token), expires_at)).fetchone()
    return token, row["id"]


def create_session(conn: psycopg.Connection, user_id: UUID, client: str, *, privileged: bool,
                   device_hash: str | None = None) -> Tokens:
    """A new session. With a device hash, the same device's earlier live session for this client ends first
    ("replaced"): logging in again on one browser or phone never piles up sessions."""
    if client not in CLIENTS:
        raise ApiError(422, "validation_failed", "Unknown client")
    if device_hash:
        conn.execute("""UPDATE auth_sessions SET revoked_at = now(), revoke_reason = 'replaced'
                        WHERE user_id = %s AND client = %s AND device_hash = %s AND revoked_at IS NULL""",
                     (user_id, client, device_hash))
    lifetime = (timedelta(hours=settings.privileged_refresh_ttl_hours) if privileged
                else timedelta(days=settings.refresh_token_ttl_days))
    # Logging in proves the user, so a new session starts "recently re-authenticated" (docs/adr/0022).
    session = conn.execute("""INSERT INTO auth_sessions (user_id, client, expires_at, reauth_at, device_hash)
                              VALUES (%s, %s, now() + %s, now(), %s) RETURNING id, expires_at""",
                           (user_id, client, lifetime, device_hash)).fetchone()
    refresh, _ = _new_refresh(conn, session["id"], session["expires_at"])
    access, access_exp = issue_access_token(user_id, session["id"], client)
    return Tokens(session["id"], access, access_exp, refresh, session["expires_at"])


def revoke_session(conn: psycopg.Connection, session_id: UUID, reason: str) -> None:
    conn.execute("""UPDATE auth_sessions SET revoked_at = now(), revoke_reason = %s
                    WHERE id = %s AND revoked_at IS NULL""", (reason, session_id))


def revoke_by_refresh(conn: psycopg.Connection, token: str) -> None:
    """Logout with the refresh token alone (the access token may have expired): ends the session that token
    belongs to, whether it is the current one or an already-rotated one. Audited when it ended a live session."""
    from app.auth import audit  # local import: auth imports this module

    row = conn.execute("""SELECT s.id, s.user_id, s.client, s.revoked_at FROM refresh_tokens t
                          JOIN auth_sessions s ON s.id = t.session_id WHERE t.token_hash = %s""",
                       (hash_refresh(token),)).fetchone()
    if row and row["revoked_at"] is None:
        revoke_session(conn, row["id"], "logout")
        audit(conn, row["user_id"], "auth.logout", "auth_session", str(row["id"]),
              {"client": row["client"], "by": "refresh_token"})


def revoke_user_sessions(conn: psycopg.Connection, user_id: UUID, reason: str, *,
                         except_session: UUID | None = None) -> int:
    return conn.execute("""UPDATE auth_sessions SET revoked_at = now(), revoke_reason = %s
                           WHERE user_id = %s AND revoked_at IS NULL AND id IS DISTINCT FROM %s""",
                        (reason, user_id, except_session)).rowcount


def rotate_refresh(conn: psycopg.Connection, token: str, *, is_privileged) -> tuple[Tokens, dict]:
    """Exchange a refresh token for a new pair. Raises refresh_invalid / refresh_reused /
    session_idle_timeout. `is_privileged(conn, user_id)` decides the idle-timeout rule."""
    from app.auth import audit  # local import: auth imports this module

    row = conn.execute(
        """SELECT t.id, t.used_at, t.expires_at < now() AS expired,
                  t.used_at > now() - make_interval(secs => %s) AS within_grace,
                  s.id AS session_id, s.user_id, s.client,
                  s.revoked_at, s.expires_at < now() AS session_expired,
                  extract(epoch FROM now() - s.last_activity_at) AS idle_seconds
           FROM refresh_tokens t JOIN auth_sessions s ON s.id = t.session_id
           WHERE t.token_hash = %s FOR UPDATE OF t, s""", (REUSE_GRACE_SECONDS, hash_refresh(token))).fetchone()
    if not row or row["revoked_at"] or row["expired"] or row["session_expired"]:
        raise ApiError(401, "refresh_invalid")
    if row["used_at"] is not None and row["within_grace"]:
        # Two parallel requests from the same browser raced with one token: benign, not theft.
        raise ApiError(409, "refresh_superseded")
    if row["used_at"] is not None:
        revoke_session(conn, row["session_id"], "refresh_reuse")
        audit(conn, row["user_id"], "auth.refresh_reuse_detected", "auth_session", str(row["session_id"]),
              {"client": row["client"]})
        conn.commit()  # keep the revocation even though we answer with an error
        raise ApiError(401, "refresh_reused")
    if is_privileged(conn, row["user_id"]) and row["idle_seconds"] > settings.privileged_idle_timeout_seconds:
        revoke_session(conn, row["session_id"], "idle_timeout")
        conn.commit()
        raise ApiError(401, "session_idle_timeout")

    session = conn.execute("SELECT expires_at FROM auth_sessions WHERE id = %s", (row["session_id"],)).fetchone()
    new_refresh, new_id = _new_refresh(conn, row["session_id"], session["expires_at"])
    conn.execute("UPDATE refresh_tokens SET used_at = now(), replaced_by = %s WHERE id = %s", (new_id, row["id"]))
    conn.execute("UPDATE auth_sessions SET last_activity_at = now() WHERE id = %s", (row["session_id"],))
    access, access_exp = issue_access_token(row["user_id"], row["session_id"], row["client"])
    return (Tokens(row["session_id"], access, access_exp, new_refresh, session["expires_at"]),
            {"user_id": row["user_id"], "client": row["client"]})
