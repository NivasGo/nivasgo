"""Visits and booking requests: tenant side (/visits, /bookings, /me/...) and owner side
(/owner/...). Rules live in app/requests.py; status changes are enforced by the database.

Reveal rules: the tenant gets the street address and the PG's phone only once a visit is confirmed
or a booking accepted; the owner gets the tenant's phone only then too. Owner reads and every
action are written to audit_log."""
from datetime import date, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, field_validator, model_validator

from app import accounts, clock
from app import payments as pay
from app import requests as rq
from app.auth import CurrentUser, audit, require, require_authenticated
from app.db import get_conn
from app.errors import ApiError
from app.flags import require_flag
from app.idempotency import IdempotencyKey, Idempotent
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.uploads import public_photo_urls

router = APIRouter(tags=["bookings"])

VisitStatus = Literal["requested", "confirmed", "new_time_proposed", "completed", "declined", "expired", "cancelled"]
BookingStatus = Literal["requested", "accepted", "confirmed", "moved_in", "moved_out", "declined", "expired",
                        "cancelled"]


# --- shared models ---------------------------------------------------------------------------------

class RequestEvent(BaseModel):
    status: str
    at: datetime


class ListingRef(BaseModel):
    slug: str
    name: str
    locality: str
    locality_te: str | None
    cover_photo_url: str | None
    cover_photo_thumb_url: str | None = None
    payee_name: str = Field(description="Who receives the money: the owner's legal name, else its name")


class Contact(BaseModel):
    address: str
    phone: str


class BedRef(BaseModel):
    room_label: str
    bed_label: str


class Reason(BaseModel):
    reason: str = Field(min_length=3, max_length=200)


CancelReasonCode = Literal["found_other", "plans_changed", "too_far"]


class TenantCancelIn(BaseModel):
    """Why the tenant cancels: a ready reason they picked (shown to each reader in their language) or their own
    words. Exactly one; there is no default."""
    reason_code: CancelReasonCode | None = None
    reason: str | None = Field(default=None, max_length=200)

    @field_validator("reason")
    @classmethod
    def trimmed(cls, v: str | None) -> str | None:
        return v.strip() or None if v else None

    @model_validator(mode="after")
    def exactly_one(self) -> "TenantCancelIn":
        if (self.reason_code is None) == (self.reason is None):
            raise ValueError("give reason_code or reason, not both")
        if self.reason is not None and len(self.reason) < 3:
            raise ValueError("reason is too short")
        return self


class SlotBody(BaseModel):
    slot_at: datetime


# --- visit slots (public) --------------------------------------------------------------------------

class VisitSlots(BaseModel):
    slots: list[datetime] = Field(description="Bookable times (IST) for the next 7 days, 30 minutes apart")
    video_visits: bool
    respond_hours: int = Field(description="Hours the owner has to reply to a request")
    hold_hours: int = Field(description="Hours a held bed waits for the booking amount")


@router.get("/public/listings/{slug}/visit-slots", response_model=VisitSlots, tags=["public"])
def visit_slots(slug: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    p = conn.execute("SELECT id, operator_id, video_visits FROM properties WHERE slug = %s AND listed",
                     (slug,)).fetchone()
    if not p:
        raise ApiError(404, "listing_not_found")
    from app.config import settings
    return {"slots": rq.visit_slots(conn, p["id"]), "video_visits": p["video_visits"],
            "respond_hours": settings.request_respond_hours,
            "hold_hours": rq.booking_hold_hours(conn, p["operator_id"])}


# --- tenant: visits --------------------------------------------------------------------------------

class VisitIn(BaseModel):
    property_id: UUID
    slot_at: datetime
    mode: Literal["in_person", "video"] = "in_person"
    note: str | None = Field(default=None, max_length=300)


class TenantVisit(BaseModel):
    id: UUID
    ref: str = Field(description="Readable reference shown to people (VS-), never used to open anything",
                     examples=["VS-7KQ4XM"])
    status: VisitStatus
    mode: Literal["in_person", "video"]
    slot_at: datetime
    proposed_slot_at: datetime | None
    note: str | None
    decline_reason: str | None
    cancel_reason: str | None = Field(description="Why it was cancelled, in the canceller's words (else see the code)")
    cancel_reason_code: CancelReasonCode | None = Field(
        default=None, description="The ready reason the tenant picked; show i18n cancel.<code>")
    respond_by: datetime
    created_at: datetime
    listing: ListingRef
    contact: Contact | None = Field(description="Address and phone, only once the visit is confirmed")
    events: list[RequestEvent]


def _listing_ref(conn, property_id: UUID) -> dict:
    row = conn.execute(
        """SELECT p.slug, p.name, l.name AS locality, l.name_te AS locality_te,
                  (SELECT media_key FROM photos ph WHERE ph.property_id = p.id AND ph.purpose = 'listing_photo'
                   AND ph.status = 'approved' ORDER BY ph.sort_order, ph.created_at LIMIT 1) AS media_key,
                  (SELECT has_variants FROM photos ph WHERE ph.property_id = p.id AND ph.purpose = 'listing_photo'
                   AND ph.status = 'approved' ORDER BY ph.sort_order, ph.created_at LIMIT 1) AS has_variants,
                  p.address, coalesce(p.contact_phone, o.phone) AS phone, coalesce(o.legal_name, o.name) AS payee_name
           FROM properties p JOIN localities l ON l.id = p.locality_id JOIN operators o ON o.id = p.operator_id
           WHERE p.id = %s""", (property_id,)).fetchone()
    urls = public_photo_urls({"status": "approved", "media_key": row["media_key"], "is_demo": False,
                              "has_variants": row["has_variants"]}) if row["media_key"] else {}
    return row | {"cover_photo_url": urls.get("url"), "cover_photo_thumb_url": urls.get("thumb_url")}


def _events(conn, column: str, rid: UUID) -> list[dict]:
    # SQL text from fixed fragments: column is a fixed column name from this module's callers; the id is a parameter.
    # nosemgrep: nivasgo-sql-built-with-string-formatting
    return conn.execute(f"SELECT status, at FROM request_events WHERE {column} = %s ORDER BY id",  # noqa: S608
                        (rid,)).fetchall()


def _tenant_visit(conn, v: dict) -> dict:
    ref = _listing_ref(conn, v["property_id"])
    reveal = v["status"] in rq.VISIT_REVEALS
    return v | {"listing": ref, "contact": {"address": ref["address"], "phone": ref["phone"]} if reveal else None,
                "events": _events(conn, "visit_id", v["id"])}


@router.post("/visits", status_code=201, response_model=TenantVisit)
def request_visit(body: VisitIn, user: CurrentUser = Depends(require_authenticated),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Schedule visit. At most 5 open requests per person; one open visit per PG. Any signed-in account may ask,
    the same rule as request to book (Srini, 2026-12-11), except at its own property: 403 own_property_visit.
    403 email_not_verified until the account's email is verified (docs/adr/0036 §5)."""
    require_flag(conn, "bookings.requests")
    accounts.require_verified_email(conn, user.id)
    v = rq.request_visit(conn, user, rq.VisitRequest(body.property_id, body.slot_at, body.mode, body.note))
    return _tenant_visit(conn, v)


@router.post("/visits/{visit_id}/cancel", response_model=TenantVisit)
def cancel_visit(visit_id: UUID, body: TenantCancelIn, user: CurrentUser = Depends(require_authenticated),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Cancel the visit, with the reason the tenant chose (a ready reason or their own words)."""
    v = rq.cancel_visit(conn, user, rq.visit_for_tenant(conn, user.id, visit_id, lock=True), body.reason,
                        body.reason_code)
    return _tenant_visit(conn, v)


@router.post("/visits/{visit_id}/accept-time", response_model=TenantVisit)
def accept_visit_time(visit_id: UUID, user: CurrentUser = Depends(require_authenticated),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Accept the time the owner proposed."""
    v = rq.accept_proposed_time(conn, user, rq.visit_for_tenant(conn, user.id, visit_id, lock=True))
    return _tenant_visit(conn, v)


@router.post("/visits/{visit_id}/reschedule", response_model=TenantVisit)
def reschedule_visit(visit_id: UUID, body: SlotBody, user: CurrentUser = Depends(require_authenticated),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Pick another time after the owner proposed one (back to Requested)."""
    v = rq.reschedule_visit(conn, user, rq.visit_for_tenant(conn, user.id, visit_id, lock=True), body.slot_at)
    return _tenant_visit(conn, v)


class TenantVisitPage(Page[TenantVisit]):
    pass


@router.get("/me/visits", response_model=TenantVisitPage)
def my_visits(page: PageParams = Depends(page_params), user: CurrentUser = Depends(require_authenticated),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The caller's own visits. Any signed-in account may ask: an owner-only account gets an empty list."""
    after = decode_cursor(page.cursor, scope="my_visits")
    rows = conn.execute(
        """SELECT * FROM visits WHERE tenant_user_id = %(u)s
             AND (%(a)s::timestamptz IS NULL OR (created_at, id) < (%(a)s, %(i)s::uuid))
           ORDER BY created_at DESC, id DESC LIMIT %(n)s""",
        {"u": user.id, "a": after[0] if after else None, "i": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    result = make_page(rows, page.limit, scope="my_visits", key=lambda r: [r["created_at"].isoformat(), str(r["id"])])
    result["items"] = [_tenant_visit(conn, v) for v in result["items"]]
    return result


# --- tenant: bookings ------------------------------------------------------------------------------

class BookingIn(BaseModel):
    property_id: UUID
    sharing: int = Field(ge=1, le=8)
    ac: bool
    attached_bath: bool
    rent_paise: int | None = Field(
        default=None, ge=1,
        description="Monthly rent of the room type the tenant chose, as shown on the listing. Rooms of the same "
                    "type can differ in rent; without it the lowest rent of the type is used")
    move_in_date: date
    stay_months: Literal[1, 3, 6, 12]
    note: str | None = Field(default=None, max_length=300)
    occupation: str | None = Field(default=None, max_length=60)
    employer_or_institute: str | None = Field(default=None, max_length=80)
    share_consent: bool = Field(description="Tenant agrees to share name, phone and occupation with this owner")

    @field_validator("note", "occupation", "employer_or_institute")
    @classmethod
    def strip(cls, v: str | None) -> str | None:
        return v.strip() or None if v else None


class TenantBooking(BaseModel):
    id: UUID
    ref: str = Field(description="Readable reference shown to people (BK-), never used to open anything",
                     examples=["BK-7KQ4XM"])
    status: BookingStatus
    sharing: int
    ac: bool
    attached_bath: bool
    rent_paise: int
    deposit_paise: int
    booking_amount_paise: int
    move_in_date: date
    stay_months: int
    note: str | None
    respond_by: datetime
    hold_expires_at: datetime | None = Field(description="Pay the booking amount before this, or the hold ends")
    decline_reason: str | None
    cancel_reason: str | None = Field(description="Why it was cancelled, in the canceller's words (else see the code)")
    cancel_reason_code: CancelReasonCode | None = Field(
        default=None, description="The ready reason the tenant picked; show i18n cancel.<code>")
    created_at: datetime
    bed: BedRef | None
    listing: ListingRef
    contact: Contact | None = Field(description="Address and phone, only once the booking is accepted")
    events: list[RequestEvent]
    pay_online: bool = Field(default=False, description="The booking amount can be paid online now")
    payment_status: Literal["paid", "refund_processing", "refunded"] | None = Field(
        default=None, description="Online payment of the booking amount, if any")
    payment_ref: str | None = Field(default=None, description="The online payment's readable reference (PY-)")
    refund_ref: str | None = Field(default=None, description="The latest refund's readable reference (RF-)")
    if_cancelled: pay.TenantCancelMoney | None = Field(
        default=None, description="What happens to the booking amount if the tenant cancels now (shown before "
                                  "they confirm): refund_online | owner_refunds_upi | owner_refunds_direct | "
                                  "not_refunded; null when nothing was paid")


def _bed_ref(conn, bed_id: UUID | None) -> dict | None:
    if not bed_id:
        return None
    return conn.execute("SELECT r.label AS room_label, b.label AS bed_label FROM beds b "
                        "JOIN rooms r ON r.id = b.room_id WHERE b.id = %s", (bed_id,)).fetchone()


def _tenant_booking(conn, b: dict) -> dict:
    ref = _listing_ref(conn, b["property_id"])
    reveal = b["status"] in rq.BOOKING_REVEALS
    paid = conn.execute(
        """SELECT o.status::text AS status, o.ref, r.status AS refund, r.ref AS refund_ref
           FROM payment_orders o LEFT JOIN LATERAL (
               SELECT status, ref FROM refunds WHERE payment_order_id = o.id ORDER BY created_at DESC LIMIT 1) r ON true
           WHERE o.booking_id = %s AND o.payment_method = 'gateway' AND o.status IN ('paid', 'refunded')
           ORDER BY o.paid_at DESC LIMIT 1""", (b["id"],)).fetchone()  # Pay by UPI shows on its own card
    payment_status = None
    if paid:
        refunding = paid["refund"] in ("requested", "processing")
        payment_status = "refunded" if paid["status"] == "refunded" else "refund_processing" if refunding else "paid"
    pay_online = False
    if b["status"] == "accepted" and b["booking_amount_paise"] >= 100:
        op = conn.execute("SELECT operator_id FROM properties WHERE id = %s", (b["property_id"],)).fetchone()
        pay_online = pay.online_status(conn, op["operator_id"])["available"]
    return b | {"listing": ref, "bed": _bed_ref(conn, b["bed_id"]),
                "contact": {"address": ref["address"], "phone": ref["phone"]} if reveal else None,
                "events": _events(conn, "booking_id", b["id"]), "pay_online": pay_online,
                "payment_status": payment_status, "payment_ref": paid["ref"] if paid else None,
                "refund_ref": paid["refund_ref"] if paid else None, "if_cancelled": pay.if_tenant_cancels(conn, b)}


@router.post("/bookings", status_code=201, response_model=TenantBooking)
def request_booking(body: BookingIn, user: CurrentUser = Depends(require_authenticated),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Request to book. No payment now; the owner has a set time to accept or decline. Any signed-in account may
    ask (Srini, 2026-12-11), except at its own property: 403 own_property_booking. 403 email_not_verified until the
    account's email is verified (docs/adr/0036 §5)."""
    require_flag(conn, "bookings.requests")
    accounts.require_verified_email(conn, user.id)
    if not body.share_consent:
        raise ApiError(422, "consent_to_share_required")
    name = (user.name or "").strip()
    if not name:
        raise ApiError(422, "validation_failed", "Add your name to your profile first")
    b = rq.request_booking(conn, user, rq.BookingRequest(
        body.property_id, body.sharing, body.ac, body.attached_bath, body.move_in_date, body.stay_months,
        body.note, body.occupation, body.employer_or_institute, name, body.rent_paise))
    return _tenant_booking(conn, b)


@router.post("/bookings/{booking_id}/cancel", response_model=TenantBooking)
def cancel_booking(booking_id: UUID, body: TenantCancelIn, user: CurrentUser = Depends(require_authenticated),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Cancel the booking, with the reason the tenant chose. A paid booking's amount goes as if_cancelled said."""
    b = rq.cancel_booking(conn, user.id, rq.booking_for_tenant(conn, user.id, booking_id, lock=True), body.reason,
                          "tenant", body.reason_code)
    pay.on_booking_closed(conn, b["id"], "tenant", user.id)
    return _tenant_booking(conn, b)


class TenantBookingPage(Page[TenantBooking]):
    pass


@router.get("/me/bookings", response_model=TenantBookingPage)
def my_bookings(page: PageParams = Depends(page_params), user: CurrentUser = Depends(require_authenticated),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The caller's own booking requests. Any signed-in account may ask (Srini, 2026-12-11): an owner-only
    account gets an empty list, never the bookings at its own properties (those are under /v1/owner)."""
    after = decode_cursor(page.cursor, scope="my_bookings")
    rows = conn.execute(
        """SELECT * FROM bookings WHERE tenant_user_id = %(u)s
             AND (%(a)s::timestamptz IS NULL OR (created_at, id) < (%(a)s, %(i)s::uuid))
           ORDER BY created_at DESC, id DESC LIMIT %(n)s""",
        {"u": user.id, "a": after[0] if after else None, "i": after[1] if after else None,
         "n": page.limit + 1}).fetchall()
    result = make_page(rows, page.limit, scope="my_bookings",
                       key=lambda r: [r["created_at"].isoformat(), str(r["id"])])
    result["items"] = [_tenant_booking(conn, b) for b in result["items"]]
    return result


class OpenRequests(BaseModel):
    open: int
    limit: int


@router.get("/me/open-requests", response_model=OpenRequests)
def my_open_requests(user: CurrentUser = Depends(require_authenticated),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    from app.config import settings
    return {"open": rq._open_count(conn, user.id), "limit": settings.max_open_requests}


# --- owner side ------------------------------------------------------------------------------------

class OwnerRequest(BaseModel):
    kind: Literal["visit", "booking"]
    id: UUID
    ref: str = Field(description="Readable reference (VS- or BK-), shown to people", examples=["BK-7KQ4XM"])
    status: str
    property_id: UUID
    property_name: str
    property_slug: str
    tenant_first_name: str
    tenant_full_name: str | None = Field(
        description="Bookings only, once accepted: the full name the tenant shared with the owner (pre-fills move-in)")
    tenant_phone: str | None = Field(description="Only once a visit is confirmed or a booking accepted")
    occupation: str | None
    employer_or_institute: str | None
    note: str | None
    slot_at: datetime | None
    proposed_slot_at: datetime | None
    mode: Literal["in_person", "video"] | None
    sharing: int | None
    ac: bool | None
    attached_bath: bool | None
    rent_paise: int | None
    deposit_paise: int | None = Field(description="Bookings: the deposit agreed at request time (paise)")
    booking_amount_paise: int | None
    move_in_date: date | None
    stay_months: int | None
    bed_id: UUID | None = Field(description="The held bed (accepted and confirmed bookings)")
    bed: BedRef | None
    respond_by: datetime
    hold_expires_at: datetime | None
    decline_reason: str | None
    cancel_reason: str | None
    cancel_reason_code: CancelReasonCode | None = Field(
        default=None, description="The ready reason the tenant picked; show i18n cancel.<code> in your language")
    created_at: datetime
    visit_check: bool = Field(
        description="A confirmed visit whose time has passed: ask the owner 'Did the visit happen?' "
                    "(Yes: complete, No: no-show)")


class OwnerRequestPage(Page[OwnerRequest]):
    hold_hours: int = Field(description="Hours a held bed waits for the booking amount")


_OWNER_ROWS = """
    SELECT * FROM (
      SELECT 'visit' AS kind, v.id, v.ref, v.status::text AS status, v.property_id, p.name AS property_name,
             p.slug AS property_slug,
             u.name AS tenant_name, u.phone AS tenant_phone_raw, NULL::text AS occupation,
             NULL::text AS employer_or_institute, v.note, v.slot_at, v.proposed_slot_at, v.mode::text AS mode,
             NULL::int AS sharing, NULL::boolean AS ac, NULL::boolean AS attached_bath, NULL::bigint AS rent_paise,
             NULL::bigint AS deposit_paise, NULL::bigint AS booking_amount_paise, NULL::date AS move_in_date,
             NULL::int AS stay_months,
             NULL::uuid AS bed_id, v.respond_by, NULL::timestamptz AS hold_expires_at, v.decline_reason,
             v.cancel_reason, v.cancel_reason_code, v.created_at,
             v.status::text IN ('confirmed', 'completed') AS reveal
      FROM visits v JOIN properties p ON p.id = v.property_id JOIN users u ON u.id = v.tenant_user_id
      WHERE p.operator_id = ANY(%(ops)s)
      UNION ALL
      SELECT 'booking', b.id, b.ref, b.status::text, b.property_id, p.name, p.slug, b.tenant_name, u.phone,
             b.occupation, b.employer_or_institute, b.note, NULL, NULL, NULL, b.sharing, b.ac, b.attached_bath,
             b.rent_paise, b.deposit_paise,
             b.booking_amount_paise, b.move_in_date, b.stay_months, b.bed_id, b.respond_by, b.hold_expires_at,
             b.decline_reason, b.cancel_reason, b.cancel_reason_code, b.created_at,
             b.status::text IN ('accepted', 'confirmed', 'moved_in')
      FROM bookings b JOIN properties p ON p.id = b.property_id JOIN users u ON u.id = b.tenant_user_id
      WHERE p.operator_id = ANY(%(ops)s)
    ) x
"""


def _owner_item(conn, r: dict) -> dict:
    return r | {"tenant_first_name": rq.first_name(r["tenant_name"]),
                "tenant_full_name": r["tenant_name"] if r["kind"] == "booking" and r["reveal"] else None,
                "tenant_phone": r["tenant_phone_raw"] if r["reveal"] else None,
                "bed": _bed_ref(conn, r["bed_id"]),
                "visit_check": r["kind"] == "visit" and r["status"] == "confirmed"
                and r["slot_at"] <= clock.now(conn)}


@router.get("/owner/requests", response_model=OwnerRequestPage)
def owner_requests(
    state: Literal["open", "all"] = Query(default="open", description="open = waiting for you or the tenant"),
    property_id: UUID | None = None,
    page: PageParams = Depends(page_params),
    user: CurrentUser = Depends(require("bookings.manage")),
    conn: psycopg.Connection = Depends(get_conn, scope="function"),
):
    """Visits and booking requests for the operator(s) you work for, newest first."""
    after = decode_cursor(page.cursor, scope=f"owner_requests:{state}")
    rows = conn.execute(
        _OWNER_ROWS + """
        WHERE (%(state)s = 'all' OR status IN ('requested', 'new_time_proposed', 'confirmed', 'accepted'))
          AND (%(pid)s::uuid IS NULL OR property_id = %(pid)s)
          AND (%(a)s::timestamptz IS NULL OR (created_at, id) < (%(a)s, %(i)s::uuid))
        ORDER BY created_at DESC, id DESC LIMIT %(n)s""",
        {"ops": list(user.operator_ids), "state": state, "pid": property_id, "a": after[0] if after else None,
         "i": after[1] if after else None, "n": page.limit + 1}).fetchall()
    result = make_page(rows, page.limit, scope=f"owner_requests:{state}",
                       key=lambda r: [r["created_at"].isoformat(), str(r["id"])])
    result["items"] = [_owner_item(conn, r) for r in result["items"]]
    audit(conn, user.id, "requests.list", "operator", None, {"count": len(result["items"]), "state": state})
    return result | {"hold_hours": rq.booking_hold_hours(conn, user.operator_id)}


class RequestsWaiting(BaseModel):
    waiting: int = Field(description="Visit and booking requests waiting for the owner's answer (status requested)")


@router.get("/owner/requests/waiting", response_model=RequestsWaiting)
def requests_waiting(
    property_id: UUID | None = None,
    user: CurrentUser = Depends(require("bookings.manage")),
    conn: psycopg.Connection = Depends(get_conn, scope="function"),
):
    """How many requests wait for an answer (the menu's badge): a count only, no personal data, so not audited.
    Only the caller's operator(s); another operator's property counts 0."""
    n = conn.execute(
        """SELECT (SELECT count(*) FROM visits v JOIN properties p ON p.id = v.property_id
                   WHERE p.operator_id = ANY(%(ops)s) AND v.status = 'requested'
                     AND (%(pid)s::uuid IS NULL OR v.property_id = %(pid)s))
                + (SELECT count(*) FROM bookings b JOIN properties p ON p.id = b.property_id
                   WHERE p.operator_id = ANY(%(ops)s) AND b.status = 'requested'
                     AND (%(pid)s::uuid IS NULL OR b.property_id = %(pid)s)) AS n""",
        {"ops": list(user.operator_ids), "pid": property_id}).fetchone()["n"]
    return {"waiting": int(n)}


def _owner_one(conn, user: CurrentUser, kind: str, rid: UUID) -> dict:
    row = conn.execute(_OWNER_ROWS + "WHERE kind = %(k)s AND id = %(id)s",
                       {"ops": list(user.operator_ids), "k": kind, "id": rid}).fetchone()
    if not row:
        raise ApiError(404, "request_not_found")
    return _owner_item(conn, row)


@router.get("/owner/bookings/{booking_id}", response_model=OwnerRequest)
def owner_booking_request(booking_id: UUID, user: CurrentUser = Depends(require("bookings.manage")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """One request to book, as in the inbox: where the Accept and Decline buttons of the owner's message land
    (`/owner/requests?booking=<id>&reply=accept|decline`, app/notifications/quick_reply.py), whichever property is
    selected and however old it is. Reading never changes it. Another operator's booking: 404."""
    item = _owner_one(conn, user, "booking", booking_id)
    audit(conn, user.id, "requests.read", "booking", str(booking_id))
    return item


class RequestLink(BaseModel):
    kind: Literal["booking", "visit"]
    request_id: UUID
    reply: Literal["accept", "decline"] | None = Field(
        None, description="Open the Accept sheet or the decline reasons (never acts); none for a plain open")


@router.get("/owner/request-links/{code}", response_model=RequestLink)
def resolve_request_link(code: str, user: CurrentUser = Depends(require("bookings.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Where the short link in the owner's SMS or push (`/r/<code>`) leads: the request it was made for. Only for an
    owner or warden of that request's operator (another operator or an unknown code: 404); a link older than 7 days
    is 410 `request_link_expired`. Resolving reads; it never accepts, declines or changes anything."""
    row = conn.execute(
        """SELECT kind, booking_id, visit_id, expires_at < now() AS expired FROM request_link_codes
           WHERE code = %s AND operator_id = ANY(%s)""", (code.upper(), list(user.operator_ids))).fetchone()
    if not row:
        raise ApiError(404, "request_not_found")
    rid = row["booking_id"] or row["visit_id"]
    if row["expired"]:
        raise ApiError(410, "request_link_expired")
    audit(conn, user.id, "requests.link_opened", row["kind"], str(rid))
    return RequestLink(kind=row["kind"], request_id=rid)


class CandidateBed(BaseModel):
    bed_id: UUID
    room_label: str
    bed_label: str
    floor: int
    suggested: bool = Field(description="The bed NivasGo suggests holding (the first one): a bed in a room that "
                                        "already has residents, then the lowest floor")


@router.get("/owner/bookings/{booking_id}/beds", response_model=list[CandidateBed])
def booking_candidate_beds(booking_id: UUID, user: CurrentUser = Depends(require("bookings.manage")),
                           conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Available beds of the requested room type at the agreed rent, to choose which one to hold; the suggested
    one first. Another operator's booking: 404."""
    return rq.candidate_beds(conn, rq.booking_for_operator(conn, user.operator_ids, booking_id))


class AcceptBody(BaseModel):
    bed_id: UUID | None = Field(default=None, description="The bed to hold, one of GET .../beds (it must be "
                                                          "available; the database refuses a bed already claimed). "
                                                          "Defaults to the suggested bed")


class PaidBody(BaseModel):
    reference: str = Field(min_length=3, max_length=80, description="UPI reference or 'cash' note")


def _owner_action(conn, user: CurrentUser, action: str, kind: str, rid: UUID) -> dict:
    audit(conn, user.id, f"{kind}.{action}", kind, str(rid))
    return _owner_one(conn, user, kind, rid)


@router.post("/owner/visits/{visit_id}/confirm", response_model=OwnerRequest)
def owner_confirm_visit(visit_id: UUID, user: CurrentUser = Depends(require("bookings.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    rq.confirm_visit(conn, user.id, rq.visit_for_operator(conn, user.operator_ids, visit_id, lock=True))
    return _owner_action(conn, user, "confirm", "visit", visit_id)


@router.post("/owner/visits/{visit_id}/propose", response_model=OwnerRequest)
def owner_propose_visit_time(visit_id: UUID, body: SlotBody, user: CurrentUser = Depends(require("bookings.manage")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    rq.propose_visit_time(conn, user.id, rq.visit_for_operator(conn, user.operator_ids, visit_id, lock=True),
                          body.slot_at)
    return _owner_action(conn, user, "propose", "visit", visit_id)


@router.post("/owner/visits/{visit_id}/decline", response_model=OwnerRequest)
def owner_decline_visit(visit_id: UUID, body: Reason, user: CurrentUser = Depends(require("bookings.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    rq.decline_visit(conn, user.id, rq.visit_for_operator(conn, user.operator_ids, visit_id, lock=True), body.reason)
    return _owner_action(conn, user, "decline", "visit", visit_id)


@router.post("/owner/visits/{visit_id}/complete", response_model=OwnerRequest)
def owner_complete_visit(visit_id: UUID, user: CurrentUser = Depends(require("bookings.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    rq.complete_visit(conn, user.id, rq.visit_for_operator(conn, user.operator_ids, visit_id, lock=True))
    return _owner_action(conn, user, "complete", "visit", visit_id)


@router.post("/owner/visits/{visit_id}/no-show", response_model=OwnerRequest)
def owner_visit_no_show(visit_id: UUID, user: CurrentUser = Depends(require("bookings.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"Did the visit happen?" answered No: the visit expires (a no show)."""
    rq.no_show_visit(conn, user.id, rq.visit_for_operator(conn, user.operator_ids, visit_id, lock=True))
    return _owner_action(conn, user, "no_show", "visit", visit_id)


@router.post("/owner/bookings/{booking_id}/accept", response_model=OwnerRequest)
def owner_accept_booking(booking_id: UUID, body: AcceptBody, user: CurrentUser = Depends(require("bookings.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Accept and hold a bed for the tenant (bed held for 24 hours while they pay the booking amount)."""
    rq.accept_booking(conn, user.id, rq.booking_for_operator(conn, user.operator_ids, booking_id, lock=True),
                      body.bed_id)
    return _owner_action(conn, user, "accept", "booking", booking_id)


@router.post("/owner/bookings/{booking_id}/undo-accept", response_model=OwnerRequest)
def owner_undo_accept_booking(booking_id: UUID, user: CurrentUser = Depends(require("bookings.manage")),
                              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Undo an Accept: the request goes back to Requested and the held bed is released. Only within
    60 seconds of the accept (the app offers it for 10), while no payment was started, and before the tenant was
    told (their message waits out this window). 409 `undo_window_passed` / `booking_payment_started` otherwise."""
    rq.undo_accept(conn, user.id, rq.booking_for_operator(conn, user.operator_ids, booking_id, lock=True))
    return _owner_action(conn, user, "undo_accept", "booking", booking_id)


@router.post("/owner/bookings/{booking_id}/decline", response_model=OwnerRequest)
def owner_decline_booking(booking_id: UUID, body: Reason, user: CurrentUser = Depends(require("bookings.manage")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    rq.decline_booking(conn, user.id, rq.booking_for_operator(conn, user.operator_ids, booking_id, lock=True),
                       body.reason)
    return _owner_action(conn, user, "decline", "booking", booking_id)


@router.post("/owner/bookings/{booking_id}/mark-paid", response_model=OwnerRequest)
def owner_mark_booking_paid(booking_id: UUID, body: PaidBody, idempotency_key: IdempotencyKey = None,
                            user: CurrentUser = Depends(require("bookings.mark_paid")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Booking amount received directly (UPI to the owner or cash). Owners only. A repeat with the same
    Idempotency-Key returns the first answer."""
    idem = Idempotent(conn, user, idempotency_key, "owner_mark_booking_paid",
                      {"booking_id": booking_id, **body.model_dump()})
    if (done := idem.replay()) is not None:
        return done
    rq.confirm_booking(conn, user.id, rq.booking_for_operator(conn, user.operator_ids, booking_id, lock=True),
                       body.reference)
    return idem.save(_owner_action(conn, user, "mark_paid", "booking", booking_id))


@router.post("/owner/bookings/{booking_id}/cancel", response_model=OwnerRequest)
def owner_cancel_booking(booking_id: UUID, body: Reason, user: CurrentUser = Depends(require("bookings.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    rq.cancel_booking(conn, user.id, rq.booking_for_operator(conn, user.operator_ids, booking_id, lock=True),
                      body.reason, "owner")
    pay.on_booking_closed(conn, booking_id, "owner", user.id)
    return _owner_action(conn, user, "cancel", "booking", booking_id)
