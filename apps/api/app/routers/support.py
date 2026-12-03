"""Contact us, the grievance complaint form, and the owner-app waitlist (sections 3b, 3e, 3g).

Personal data: a name and a mobile number or email (and the message). It is stored in support_tickets /
app_waitlist, read only by support roles in the admin console (every read and close is audit-logged), never
returned to the public (the person gets only the ticket number) and never logged. The visitor's IP does not
reach the API (the web server calls it), so limits are per contact plus an overall cap.
"""
import secrets
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field, model_validator

from app.auth import CurrentUser, audit, require
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.notifications import notify
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.routers.auth import EMAIL_PATTERN
from app.security import ratelimit

public_router = APIRouter(prefix="/public", tags=["public"])
admin_router = APIRouter(prefix="/admin", tags=["admin"])

SUPPORT_ROLES = ("platform_admin", "support")
Topic = Literal["booking", "payment", "safety", "listing", "account", "other", "grievance"]
Language = Literal["en", "te", "hi"]
PHONE = r"^\+91[6-9]\d{9}$"
PER_CONTACT = (3, 3600)       # tickets an hour from one mobile number or email
ALL_TICKETS = (300, 3600)     # tickets an hour in total (the site cannot be used to flood the queue)
WAITLIST_PER_CONTACT = (3, 24 * 3600)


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

    @model_validator(mode="after")
    def _one_contact(self) -> "TicketIn":
        if not self.phone and not self.email:
            raise ApiError(422, "contact_required")
        return self


class TicketCreated(BaseModel):
    ref: str = Field(description="The ticket number to quote, e.g. NG-7K2QAB")


@public_router.post("/support-tickets", response_model=TicketCreated, status_code=201)
def create_support_ticket(body: TicketIn, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """'Write to us' (and the grievance form, topic 'grievance'): stores the ticket for support and sends an
    acknowledgement with the ticket number to the email (or else the mobile number) given."""
    ratelimit.hit(conn, "support_ticket", _contact(body.phone, body.email), PER_CONTACT)
    ratelimit.hit(conn, "support_ticket_all", "all", ALL_TICKETS)
    ref = "NG-" + "".join(secrets.choice("23456789ABCDEFGHJKLMNPQRSTUVWXYZ") for _ in range(6))
    conn.execute(
        """INSERT INTO support_tickets (ref, topic, name, phone, email, booking_ref, message, language)
           VALUES (%s, %s, %s, %s, %s, %s, %s, %s)""",
        (ref, body.topic, body.name.strip(), body.phone, body.email, (body.booking_ref or "").strip() or None,
         body.message.strip(), body.language))
    language = "te" if body.language == "te" else "en"
    notify(conn, event_key="support.ack", channels=["email_ses"] if body.email else ["sms_dlt"], language=language,
           variables={"ref": ref}, to_email=body.email, to_phone=None if body.email else body.phone,
           dedupe_key=f"support_ack:{ref}")
    return {"ref": ref}


class WaitlistIn(BaseModel):
    phone: str | None = Field(default=None, pattern=PHONE)
    email: str | None = Field(default=None, pattern=EMAIL_PATTERN, max_length=254)
    language: Language = "en"

    @model_validator(mode="after")
    def _one_contact(self) -> "WaitlistIn":
        if bool(self.phone) == bool(self.email):
            raise ApiError(422, "contact_required")
        return self


class WaitlistOut(BaseModel):
    recorded: bool


@public_router.post("/app-waitlist", response_model=WaitlistOut, status_code=201)
def join_app_waitlist(body: WaitlistIn, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """'Tell me when it's ready' on /app. Stored once per mobile number or email (the answer is the same
    either way, so it does not reveal who signed up)."""
    ratelimit.hit(conn, "app_waitlist", _contact(body.phone, body.email), WAITLIST_PER_CONTACT)
    ratelimit.hit(conn, "app_waitlist_all", "all", ALL_TICKETS)
    conn.execute(
        """INSERT INTO app_waitlist (phone, email, language) VALUES (%s, %s, %s) ON CONFLICT DO NOTHING""",
        (body.phone, body.email, body.language))
    return {"recorded": True}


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
                          user: CurrentUser = Depends(require(*SUPPORT_ROLES)),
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
def close_support_ticket(ticket_id: UUID, body: CloseIn, user: CurrentUser = Depends(require(*SUPPORT_ROLES)),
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
    """Retention: closed tickets after SUPPORT_TICKET_RETENTION_DAYS; waitlist rows 90 days after notifying."""
    tickets = conn.execute(
        "DELETE FROM support_tickets WHERE status = 'closed' AND closed_at < now() - make_interval(days => %s)",
        (settings.support_ticket_retention_days,)).rowcount
    waitlist = conn.execute(
        "DELETE FROM app_waitlist WHERE notified_at < now() - interval '90 days'").rowcount
    return {"support_tickets_deleted": tickets, "app_waitlist_deleted": waitlist}
