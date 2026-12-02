"""Accounts without passwords (docs/adr/0022): one user per verified mobile, at most one verified email.

Every way in (log in, sign up, guest request, finish creating an account) ends here, so there is one
code path for creating a user, attaching contact details and starting a session:

- `find_user`: the account for a phone, or for a *verified* email (an unverified one never logs anyone in).
- `create_account`: a tenant account for a verified phone (terms accepted), optionally with an email.
- `fill_profile`: a name and email for an existing account, never overwriting what it already has.
- `offer_email`: saves an unverified email (or a pending change) and sends a code + link to it.
- `confirm_email` / `change_phone`: after a code (or link) to the new address; the old one is told.
- `issue_ticket` / `peek_ticket` / `use_ticket`: "Finish creating your account" after a verified code
  for an identifier that has no account yet.
"""
import hashlib
import secrets
from dataclasses import dataclass
from datetime import datetime
from uuid import UUID

import psycopg

from app.auth import audit
from app.config import settings
from app.errors import ApiError
from app.notifications import notify
from app.security import otp
from app.security.otp import Identifier

TICKET_TTL_SECONDS = 15 * 60


def find_user(conn: psycopg.Connection, ident: Identifier) -> dict | None:
    where = "phone = %s" if ident.kind == "phone" else "email = %s AND email_verified_at IS NOT NULL"
    return conn.execute(f"""SELECT id, phone, name, email, email_verified_at, language, active, terms_accepted_at
                            FROM users WHERE {where}""", (ident.value,)).fetchone()  # noqa: S608


def create_account(conn: psycopg.Connection, *, phone: str, name: str | None, language: str,
                   verified_email: str | None = None, via: str) -> dict:
    """A tenant account for a phone that has just been verified. The caller has the terms accepted."""
    if verified_email:
        _release_unverified(conn, verified_email)
    user = conn.execute(
        """INSERT INTO users (phone, name, language, email, email_verified_at, terms_version, terms_accepted_at,
                              privacy_version, privacy_accepted_at)
           VALUES (%s, %s, %s, %s, CASE WHEN %s THEN now() END, %s, now(), %s, now())
           RETURNING id, phone, name, email, email_verified_at, language, active, terms_accepted_at""",
        (phone, name, language, verified_email, verified_email is not None, settings.terms_version,
         settings.privacy_notice_version)).fetchone()
    conn.execute("INSERT INTO role_grants (user_id, role) VALUES (%s, 'tenant')", (user["id"],))
    audit(conn, user["id"], "account.created", "user", str(user["id"]),
          {"via": via, "terms_version": settings.terms_version, "privacy_version": settings.privacy_notice_version,
           "email_verified": verified_email is not None})
    return user


def fill_profile(conn: psycopg.Connection, user: dict, *, name: str | None, email: str | None, ip: str) -> None:
    """Details typed on a sign-up or guest form for an account that may already exist: a name only if it
    has none; an email is offered (code + link) unless it is already the verified one."""
    if name and not user["name"]:
        conn.execute("UPDATE users SET name = %s WHERE id = %s", (name, user["id"]))
    if email:
        try:
            offer_email(conn, user["id"], email, ip)
        except ApiError as e:  # too many codes to that inbox: the login or request still goes ahead
            if e.code != "rate_limited":
                raise


def offer_email(conn: psycopg.Connection, user_id: UUID, email: str, ip: str) -> None:
    """Add an email to an account. With no verified email yet, it is saved unverified (so messages can say
    where the link went) and a code + link is sent to it. With a verified one, it stays as it is until the
    new address is verified (a change: the old address is then told)."""
    email = email.strip().lower()
    u = conn.execute("SELECT email, email_verified_at, language FROM users WHERE id = %s", (user_id,)).fetchone()
    if u["email_verified_at"] and u["email"] == email:
        return
    if not u["email_verified_at"]:
        conn.execute("UPDATE users SET email = %s WHERE id = %s", (email, user_id))
    otp.request_code(conn, Identifier("email", email), ip, u["language"], purpose="contact", user_id=user_id)


def _release_unverified(conn: psycopg.Connection, email: str, keep: UUID | None = None) -> None:
    """An address someone has just proved is theirs leaves any account that only typed it."""
    conn.execute("""UPDATE users SET email = NULL WHERE email = %s AND email_verified_at IS NULL
                    AND id IS DISTINCT FROM %s""", (email, keep))


def confirm_email(conn: psycopg.Connection, user_id: UUID, email: str, *, via: str) -> None:
    """The person proved control of `email` (code or link). It becomes the account's one verified email;
    a previous verified address is told about the change."""
    email = email.strip().lower()
    taken = conn.execute("SELECT 1 FROM users WHERE email = %s AND email_verified_at IS NOT NULL AND id <> %s",
                         (email, user_id)).fetchone()
    if taken:
        raise ApiError(409, "email_in_use")
    u = conn.execute("SELECT email, email_verified_at, language FROM users WHERE id = %s FOR UPDATE",
                     (user_id,)).fetchone()
    old = u["email"] if u["email_verified_at"] and u["email"] != email else None
    if u["email_verified_at"] and u["email"] == email:
        return
    _release_unverified(conn, email, keep=user_id)
    conn.execute("UPDATE users SET email = %s, email_verified_at = now() WHERE id = %s", (email, user_id))
    if old:
        notify(conn, event_key="account.email_changed", channels=["email_ses"], language=u["language"],
               variables={}, to_email=old, user_id=user_id)
    audit(conn, user_id, "account.email_changed" if old else "account.email_verified", "user", str(user_id),
          {"via": via})


def change_phone(conn: psycopg.Connection, user_id: UUID, phone: str) -> None:
    """The person proved control of a new mobile number. The old number is told."""
    if conn.execute("SELECT 1 FROM users WHERE phone = %s AND id <> %s", (phone, user_id)).fetchone():
        raise ApiError(409, "phone_in_use")
    u = conn.execute("SELECT phone, language FROM users WHERE id = %s FOR UPDATE", (user_id,)).fetchone()
    if u["phone"] == phone:
        return
    conn.execute("UPDATE users SET phone = %s WHERE id = %s", (phone, user_id))
    notify(conn, event_key="account.phone_changed", channels=["sms_dlt", "whatsapp"], language=u["language"],
           variables={"last4": phone[-4:]}, to_phone=u["phone"], user_id=user_id)
    audit(conn, user_id, "account.phone_changed", "user", str(user_id))


# --- "Finish creating your account" ---------------------------------------------------------------

@dataclass(frozen=True)
class Ticket:
    id: UUID
    ident: Identifier
    expires_at: datetime


def _ticket_hash(token: str) -> str:
    return hashlib.sha256(token.encode()).hexdigest()


def issue_ticket(conn: psycopg.Connection, ident: Identifier) -> tuple[str, datetime]:
    token = secrets.token_urlsafe(32)
    row = conn.execute(
        f"""INSERT INTO signup_tickets (token_hash, {ident.kind}, expires_at)
            VALUES (%s, %s, now() + make_interval(secs => %s)) RETURNING expires_at""",  # noqa: S608
        (_ticket_hash(token), ident.value, TICKET_TTL_SECONDS)).fetchone()
    return token, row["expires_at"]


def peek_ticket(conn: psycopg.Connection, token: str) -> Ticket:
    row = conn.execute("""SELECT id, phone, email, expires_at FROM signup_tickets
                          WHERE token_hash = %s AND used_at IS NULL AND expires_at > now() FOR UPDATE""",
                       (_ticket_hash(token),)).fetchone()
    if not row:
        raise ApiError(401, "signup_expired")
    return Ticket(row["id"], Identifier.of(row["phone"], row["email"]), row["expires_at"])


def use_ticket(conn: psycopg.Connection, ticket: Ticket) -> None:
    conn.execute("UPDATE signup_tickets SET used_at = now() WHERE id = %s", (ticket.id,))
