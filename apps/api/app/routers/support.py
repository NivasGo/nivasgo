"""Contact us, the grievance complaint form, and the owner-app waitlist (sections 3b, 3e, 3g).

Personal data: a name and a mobile number or email (and the message). It is stored in support_tickets /
app_waitlist, read only by support roles in the admin console (every read and close is audit-logged), never
returned to the public (the person gets only the ticket number) and never logged.

Anyone can send these forms, so (Srini, 2026-12-03):
- Cloudflare Turnstile on every one (app/integrations/turnstile.py) unless the person is logged in.
- Limits per visitor IP (app/auth.py: client_ip) and per contact. The overall volume never blocks anyone: past
  ALL_TICKETS_ALERT an hour the admins get one email (admin.support_flood).
- An anonymous ticket never sends an SMS (the number is not verified): the ticket number is shown on screen and
  the acknowledgement goes by email only, if one was given. A logged-in person (verified mobile) can get the SMS.
- The owner-app waitlist is double opt-in: a confirm link by email or a code by SMS; only confirmed entries get
  the launch notice, and unconfirmed ones are deleted after APP_WAITLIST_UNCONFIRMED_DAYS (7).
"""
import hashlib
import hmac
import secrets
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Request
from fastapi.security import HTTPAuthorizationCredentials
from pydantic import BaseModel, Field, model_validator

from app import permissions as perm
from app.auth import CurrentUser, audit, bearer, client_ip, current_user, require
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.integrations import turnstile
from app.notifications import notify
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.routers.auth import EMAIL_PATTERN
from app.security import ratelimit

public_router = APIRouter(prefix="/public", tags=["public"])
admin_router = APIRouter(prefix="/admin", tags=["admin"])

Topic = Literal["booking", "payment", "safety", "listing", "account", "other", "grievance"]
Language = Literal["en", "te", "hi"]
PHONE = r"^\+91[6-9]\d{9}$"
PER_CONTACT = (3, 3600)       # tickets an hour from one mobile number or email
PER_IP = (5, 3600)            # tickets an hour from one visitor IP
ALL_TICKETS_ALERT = 300       # more than this in an hour: email the admins (never blocks)
WAITLIST_PER_CONTACT = (3, 24 * 3600)
WAITLIST_PER_IP = (10, 24 * 3600)
CONFIRM_LINK_HOURS = 24
CODE_MINUTES = 10
CODE_ATTEMPTS = 5


def optional_user(request: Request, credentials: HTTPAuthorizationCredentials | None = Depends(bearer),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")) -> CurrentUser | None:
    """The logged-in person, or None for a visitor (these forms work without an account)."""
    if credentials is None:
        return None
    return current_user(request, credentials, conn)


def _flood_check(conn: psycopg.Connection, bucket: str) -> None:
    """Count every submission; past ALL_TICKETS_ALERT in an hour tell the admins once that hour. Never blocks."""
    ratelimit.record(conn, bucket, "all")
    n = ratelimit.count(conn, bucket, "all", 3600)
    if n <= ALL_TICKETS_ALERT:
        return
    hour = datetime.now().strftime("%Y%m%d%H")
    admins = conn.execute(
        """SELECT DISTINCT u.id, u.email, u.language FROM role_grants g JOIN users u ON u.id = g.user_id
           WHERE g.role IN ('platform_admin', 'support') AND g.revoked_at IS NULL AND u.active
             AND u.email_verified_at IS NOT NULL ORDER BY u.id""").fetchall()
    for a in admins:
        notify(conn, event_key="admin.support_flood", channels=["email_ses"],
               language="te" if a["language"] == "te" else "en", variables={"count": str(ALL_TICKETS_ALERT)},
               to_email=a["email"], user_id=a["id"], dedupe_key=f"admin.support_flood:{bucket}:{hour}:{a['id']}")


def _contact(phone: str | None, email: str | None) -> str:
    return phone or (email or "").lower()


class TicketIn(BaseModel):
    name: str = Field(min_length=2, max_length=80)
    phone: str | None = Field(default=None, pattern=PHONE, description="Mobile number or email (at least one)")
    email: str | None = Field(default=None, pattern=EMAIL_PATTERN, max_length=254)
    topic: Topic
    booking_ref: str | None = Field(default=None, max_length=40)
    message: str = Field(min_length=10, max_length=2000)
    language: Language = "en"
    turnstile_token: str | None = Field(default=None, max_length=2048,
                                        description="From the Turnstile widget; required unless logged in")

    @model_validator(mode="after")
    def _one_contact(self) -> "TicketIn":
        if not self.phone and not self.email:
            raise ApiError(422, "contact_required")
        return self


class TicketCreated(BaseModel):
    ref: str = Field(description="The ticket number to quote, e.g. NG-7K2QAB")


@public_router.post("/support-tickets", response_model=TicketCreated, status_code=201)
def create_support_ticket(body: TicketIn, request: Request, user: CurrentUser | None = Depends(optional_user),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """'Write to us' (and the grievance form, topic 'grievance'): stores the ticket for support. The ticket number
    is returned (shown on screen) and sent by email if one was given; by SMS only to a logged-in person's verified
    mobile, never to a number typed into the form."""
    ip = client_ip(request)
    if user is None:
        turnstile.check(body.turnstile_token, ip)
    ratelimit.hit(conn, "support_ticket_ip", ip, PER_IP)
    ratelimit.hit(conn, "support_ticket", _contact(body.phone, body.email), PER_CONTACT)
    _flood_check(conn, "support_ticket_all")
    ref = "NG-" + "".join(secrets.choice("23456789ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(6))
    conn.execute(
        """INSERT INTO support_tickets (ref, topic, name, phone, email, booking_ref, message, language)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
        (ref, body.topic, body.name.strip(), body.phone, body.email, (body.booking_ref or "").strip() or None,
         body.message.strip(), body.language))
    language = "te" if body.language == "te" else "en"
    if body.email:
        notify(conn, event_key="support.ack", channels=["email_ses"], language=language, variables={"ref": ref},
               to_email=body.email, dedupe_key=f"support_ack:{ref}")
    elif user is not None and (own := conn.execute(  # the account's own mobile, only once proven by a code
            "SELECT phone FROM users WHERE id = %s AND phone_verified_at IS NOT NULL", (user.id,)).fetchone()):
        notify(conn, event_key="support.ack", channels=["sms_dlt"], language=language, variables={"ref": ref},
               to_phone=own["phone"], user_id=user.id, dedupe_key=f"support_ack:{ref}")
    return {"ref": ref}


class WaitlistIn(BaseModel):
    phone: str | None = Field(default=None, pattern=PHONE)
    email: str | None = Field(default=None, pattern=EMAIL_PATTERN, max_length=254)
    language: Language = "en"
    turnstile_token: str | None = Field(default=None, max_length=2048)

    @model_validator(mode="after")
    def _one_contact(self) -> "WaitlistIn":
        if bool(self.phone) == bool(self.email):
            raise ApiError(422, "contact_required")
        return self


class WaitlistOut(BaseModel):
    recorded: bool
    confirm_by: Literal["email_link", "sms_code"] = Field(
        description="How to confirm: the link in the email, or the code sent by SMS (POST .../confirm)")


def _hash(secret: str) -> str:
    return hmac.new(settings.app_secret.encode(), b"app_waitlist:" + secret.encode(), hashlib.sha256).hexdigest()


@public_router.post("/app-waitlist", response_model=WaitlistOut, status_code=201)
def join_app_waitlist(body: WaitlistIn, request: Request,
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """'Tell me when it's ready' on /app. Double opt-in: an email gets a confirm link, a mobile number a code by
    SMS. The answer is the same whether or not the contact was already on the list (it reveals nothing)."""
    ip = client_ip(request)
    turnstile.check(body.turnstile_token, ip)
    ratelimit.hit(conn, "app_waitlist_ip", ip, WAITLIST_PER_IP)
    ratelimit.hit(conn, "app_waitlist", _contact(body.phone, body.email), WAITLIST_PER_CONTACT)
    _flood_check(conn, "app_waitlist_all")
    language = "te" if body.language == "te" else "en"
    if body.email:
        secret, expires = secrets.token_urlsafe(32), f"{CONFIRM_LINK_HOURS} hours"
    else:
        secret, expires = f"{secrets.randbelow(10 ** 6):06d}", f"{CODE_MINUTES} minutes"
    row = conn.execute(
        """INSERT INTO app_waitlist (phone, email, language, confirm_hash, confirm_expires_at)
           VALUES (%(p)s, %(e)s, %(l)s, %(h)s, now() + %(x)s::interval)
           ON CONFLICT ((coalesce(phone, lower(email)))) DO UPDATE
               SET confirm_hash = EXCLUDED.confirm_hash, confirm_expires_at = EXCLUDED.confirm_expires_at,
                   confirm_attempts = 0, language = EXCLUDED.language
               WHERE app_waitlist.confirmed_at IS NULL
           RETURNING id""",
        {"p": body.phone, "e": body.email, "l": body.language, "h": _hash(secret), "x": expires}).fetchone()
    if row is not None:  # new, or not yet confirmed: send (again). Already confirmed: nothing to send.
        if body.email:
            link = f"{settings.web_base_url.rstrip('/')}/app/confirm?token={secret}"
            notify(conn, event_key="app_waitlist.confirm", channels=["email_ses"], language=language,
                   variables={"link": link}, to_email=body.email,
                   dedupe_key=f"app_waitlist:{row['id']}:{_hash(secret)[:16]}")
        else:
            notify(conn, event_key="app_waitlist.code", channels=["sms_dlt"], language=language,
                   variables={"code": secret}, to_phone=body.phone,
                   dedupe_key=f"app_waitlist:{row['id']}:{_hash(secret)[:16]}")
    return {"recorded": True, "confirm_by": "email_link" if body.email else "sms_code"}


class WaitlistConfirmIn(BaseModel):
    token: str | None = Field(default=None, max_length=100, description="From the email link")
    phone: str | None = Field(default=None, pattern=PHONE)
    code: str | None = Field(default=None, pattern=r"^\d{6}$")

    @model_validator(mode="after")
    def _one_way(self) -> "WaitlistConfirmIn":
        if bool(self.token) == bool(self.phone and self.code):
            raise ApiError(422, "validation_failed")
        return self


class WaitlistConfirmed(BaseModel):
    confirmed: bool


@public_router.post("/app-waitlist/confirm", response_model=WaitlistConfirmed)
def confirm_app_waitlist(body: WaitlistConfirmIn, request: Request,
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirm a waitlist entry with the email link's token, or the mobile number and the SMS code (5 tries)."""
    ratelimit.hit(conn, "app_waitlist_confirm_ip", client_ip(request), (30, 3600))
    if body.token:
        row = conn.execute(
            """UPDATE app_waitlist SET confirmed_at = now(), confirm_hash = NULL, confirm_expires_at = NULL
               WHERE confirm_hash = %s AND email IS NOT NULL AND confirm_expires_at > now()
                 AND confirmed_at IS NULL RETURNING id""", (_hash(body.token),)).fetchone()
    else:
        entry = conn.execute(
            """UPDATE app_waitlist SET confirm_attempts = confirm_attempts + 1
               WHERE phone = %s AND confirmed_at IS NULL AND confirm_expires_at > now()
               RETURNING id, confirm_hash, confirm_attempts""", (body.phone,)).fetchone()
        ok = (entry is not None and entry["confirm_attempts"] <= CODE_ATTEMPTS
              and hmac.compare_digest(entry["confirm_hash"] or "", _hash(body.code or "")))
        row = conn.execute(
            """UPDATE app_waitlist SET confirmed_at = now(), confirm_hash = NULL, confirm_expires_at = NULL
               WHERE id = %s RETURNING id""", (entry["id"],)).fetchone() if ok else None
        if entry is not None and not ok:
            conn.commit()  # keep the attempt count even though this request fails
    if row is None:
        raise ApiError(400, "confirm_invalid")
    return {"confirmed": True}


class SupportTicket(BaseModel):
    id: UUID
    ref: str
    topic: Topic
    name: str
    phone: str | None
    email: str | None
    booking_ref: str | None
    message: str
    language: Language
    status: Literal["open", "closed"]
    close_note: str | None
    created_at: datetime
    closed_at: datetime | None


class SupportTicketPage(Page[SupportTicket]):
    pass


_COLS = """id, ref, topic, name, phone, email, booking_ref, message, language, status, close_note, created_at,
           closed_at"""


@admin_router.get("/support-tickets", response_model=SupportTicketPage)
def admin_support_tickets(status: Literal["open", "closed"] = "open", page: PageParams = Depends(page_params),
                          user: CurrentUser = Depends(require(perm.SUPPORT_TICKETS)),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Tickets for the support team, oldest open first. Reading them is audit-logged (personal data)."""
    scope = f"support:{status}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        f"""SELECT {_COLS} FROM support_tickets
            WHERE status = %(st)s AND (%(a)s::timestamptz IS NULL OR (created_at, id) > (%(a)s, %(i)s::uuid))
            ORDER BY created_at, id LIMIT %(n)s""",  # noqa: S608 (fixed column list)
        {"st": status, "a": after[0] if after else None, "i": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    audit(conn, user.id, "admin.support.list", "support_ticket", None, {"status": status, "count": len(rows)})
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["created_at"].isoformat(), str(r["id"])])


class CloseIn(BaseModel):
    note: str = Field(min_length=2, max_length=500, description="What was done (kept with the ticket)")


@admin_router.post("/support-tickets/{ticket_id}/close", response_model=SupportTicket)
def close_support_ticket(ticket_id: UUID, body: CloseIn, user: CurrentUser = Depends(require(perm.SUPPORT_TICKETS)),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = conn.execute(
        f"""UPDATE support_tickets SET status = 'closed', closed_by = %s, closed_at = now(), close_note = %s
            WHERE id = %s AND status = 'open' RETURNING {_COLS}""",  # noqa: S608 (fixed column list)
        (user.id, body.note.strip(), ticket_id)).fetchone()
    if row is None:
        raise ApiError(404, "ticket_not_found")
    audit(conn, user.id, "admin.support.close", "support_ticket", str(ticket_id), {"ref": row["ref"]})
    return row


def purge_expired(conn: psycopg.Connection) -> dict[str, int]:
    """Retention: closed tickets after SUPPORT_TICKET_RETENTION_DAYS; unconfirmed waitlist entries after
    APP_WAITLIST_UNCONFIRMED_DAYS; confirmed ones 90 days after the launch notice."""
    tickets = conn.execute(
        "DELETE FROM support_tickets WHERE status = 'closed' AND closed_at < now() - make_interval(days => %s)",
        (settings.support_ticket_retention_days,)).rowcount
    waitlist = conn.execute(
        """DELETE FROM app_waitlist WHERE notified_at < now() - interval '90 days'
              OR (confirmed_at IS NULL AND created_at < now() - make_interval(days => %s))""",
        (settings.app_waitlist_unconfirmed_days,)).rowcount
    return {"support_tickets_deleted": tickets, "app_waitlist_deleted": waitlist}
