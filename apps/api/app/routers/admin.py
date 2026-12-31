"""Admin console (phase 8, docs/adr/0021). Platform roles only, TOTP-verified (require()).

Who may do what (give each role only what its work needs):
- platform_admin: everything below.
- moderator: listings (suspend/reinstate); photos and reviews live in their own routers.
- support: bookings and disputes, user lookup, data requests (erasure itself: platform_admin).
- finance: payments, reconciliation, payment accounts, platform fee (payments router).
Document verification, templates, integrations, feature flags and the audit log: platform_admin.

Reads of personal data (user lookup, booking lists, exports) and every action are audit-logged."""
import json
import re
from datetime import date, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app import payments as pay
from app import permissions as perm
from app import photo_edits, refs
from app import requests as rq
from app.auth import CurrentUser, audit, require
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.languages import Language
from app.notifications.service import notify
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.privacy import KEPT_NOTE, build_export, erase_user, erasure_blockers
from app.routers.privacy import DATA_REQUEST_COLUMNS, DISPUTE_FROM, Dispute
from app.security import ratelimit

router = APIRouter(prefix="/admin", tags=["admin"])



def _keyset(after: list | None) -> dict:
    return {"a": after[0] if after else None, "i": after[1] if after else None}


# --- overview ------------------------------------------------------------------------------------

class Overview(BaseModel):
    documents_waiting: int
    photos_waiting: int
    reviews_waiting: int
    reviews_flagged: int
    disputes_open: int
    erasure_requests_open: int
    erasure_requests_overdue: int
    payments_stuck: int = Field(description="Orders still open more than an hour after creation")
    refunds_unsettled: int = Field(description="Refunds requested/processing, plus unresolved refund attempts")
    integration_failures_24h: int
    listings_suspended: int
    authority_requests_waiting: int = Field(description="Authority requests waiting for approval (two needed)")


@router.get("/overview", response_model=Overview)
def admin_overview(user: CurrentUser = Depends(require("platform.overview")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Counts for every queue (no personal data)."""
    return conn.execute(
        """SELECT
             (SELECT count(*) FROM compliance_documents WHERE verified_at IS NULL AND rejected_at IS NULL)
                 AS documents_waiting,
             (SELECT count(*) FROM photos WHERE status = 'pending') AS photos_waiting,
             (SELECT count(*) FROM reviews WHERE status = 'pending') AS reviews_waiting,
             (SELECT count(*) FROM reviews WHERE status = 'published' AND flagged_reason IS NOT NULL)
                 AS reviews_flagged,
             (SELECT count(*) FROM disputes WHERE status = 'open') AS disputes_open,
             (SELECT count(*) FROM data_requests WHERE kind = 'erasure' AND status = 'requested')
                 AS erasure_requests_open,
             (SELECT count(*) FROM data_requests WHERE kind = 'erasure' AND status = 'requested'
                  AND due_by < now()) AS erasure_requests_overdue,
             (SELECT count(*) FROM payment_orders WHERE status IN ('created', 'pending')
                  AND provider_order_id IS NOT NULL AND created_at < now() - interval '1 hour'
                  AND created_at > now() - interval '3 days') AS payments_stuck,
             (SELECT count(*) FROM refunds WHERE status IN ('requested', 'processing'))
               + (SELECT count(*) FROM refund_attempts WHERE resolved_at IS NULL) AS refunds_unsettled,
             (SELECT count(*) FROM integration_events WHERE NOT ok AND at > now() - interval '24 hours')
                 AS integration_failures_24h,
             (SELECT count(*) FROM properties WHERE suspended_at IS NOT NULL) AS listings_suspended,
             (SELECT count(*) FROM authority_requests WHERE status = 'requested') AS authority_requests_waiting"""
    ).fetchone()


# --- compliance verification -------------------------------------------------------------------

class QueueDocument(BaseModel):
    id: UUID
    property_id: UUID
    property: str
    locality: str | None
    operator: str
    doc_type: str
    doc_number: str
    issued_on: date
    expires_on: date | None
    upload_id: UUID | None = Field(description="Open with GET /v1/files/{upload_id} (logged, link valid 5 min)")
    created_at: datetime
    verified_at: datetime | None
    rejected_at: datetime | None
    rejection_reason: str | None


class QueueDocumentPage(Page[QueueDocument]):
    pass


DOC_STATES = {
    "waiting": "d.verified_at IS NULL AND d.rejected_at IS NULL",
    "expiring": "d.verified_at IS NOT NULL AND d.expires_on IS NOT NULL AND d.expires_on < current_date + 30",
    "rejected": "d.rejected_at IS NOT NULL",
}


@router.get("/compliance-documents", response_model=QueueDocumentPage)
def document_queue(state: Literal["waiting", "expiring", "rejected"] = "waiting",
                   page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("compliance.verify")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Documents waiting for a check (oldest first), verified ones expiring within 30 days, or rejected."""
    scope = f"documents:{state}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        f"""SELECT d.*, d.doc_type::text AS doc_type, p.name AS property, p.locality, o.name AS operator
            FROM compliance_documents d JOIN properties p ON p.id = d.property_id
            JOIN operators o ON o.id = p.operator_id
            WHERE {DOC_STATES[state]}
              AND (%(a)s::timestamptz IS NULL OR (d.created_at, d.id) > (%(a)s, %(i)s::uuid))
            ORDER BY d.created_at, d.id LIMIT %(n)s""", _keyset(after) | {"n": page.limit + 1}).fetchall()
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["created_at"].isoformat(), str(r["id"])])


class ReasonIn(BaseModel):
    reason: str = Field(min_length=5, max_length=300, description="Shown to the person affected")


@router.post("/compliance-documents/{document_id}/reject", response_model=QueueDocument)
def reject_document(document_id: UUID, body: ReasonIn, user: CurrentUser = Depends(require("compliance.verify")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The document does not prove what it should (wrong, expired, unreadable). The owner is told why
    and uploads another; a rejected document never counts towards the Safe Stay badge."""
    row = conn.execute(
        """UPDATE compliance_documents SET rejected_at = now(), rejected_by = %s, rejection_reason = %s
           WHERE id = %s AND verified_at IS NULL AND rejected_at IS NULL RETURNING property_id""",
        (user.id, body.reason.strip(), document_id)).fetchone()
    if row is None:
        if conn.execute("SELECT 1 FROM compliance_documents WHERE id = %s", (document_id,)).fetchone():
            raise ApiError(409, "document_wrong_state")
        raise ApiError(404, "document_not_found")
    doc = conn.execute(
        """SELECT d.*, d.doc_type::text AS doc_type, p.name AS property, p.locality, o.name AS operator
           FROM compliance_documents d JOIN properties p ON p.id = d.property_id
           JOIN operators o ON o.id = p.operator_id WHERE d.id = %s""", (document_id,)).fetchone()
    rq.tell_owners(conn, row["property_id"], "compliance.rejected",
                   {"property": doc["property"], "reason": body.reason.strip()},
                   dedupe=f"document:{document_id}:rejected")
    audit(conn, user.id, "compliance.reject", "compliance_document", str(document_id), {"reason": body.reason})
    return doc


# --- listings ------------------------------------------------------------------------------------

class AdminListing(BaseModel):
    id: UUID
    name: str
    slug: str
    locality: str | None
    city: str | None
    operator: str
    listed: bool
    suspended_at: datetime | None
    suspension_reason: str | None
    approved_photos: int
    pending_photos: int
    badge: bool = Field(description="Safe Stay badge currently earned")
    created_at: datetime


class AdminListingPage(Page[AdminListing]):
    pass


LISTING_STATES = {"listed": "p.listed", "unlisted": "NOT p.listed AND p.suspended_at IS NULL",
                  "suspended": "p.suspended_at IS NOT NULL"}
LISTING_SELECT = """
    SELECT p.id, p.name, p.slug, p.locality, p.city, o.name AS operator, p.listed, p.suspended_at,
           p.suspension_reason, p.created_at,
           (SELECT count(*) FROM photos ph WHERE ph.property_id = p.id AND ph.review_id IS NULL
                AND ph.status = 'approved') AS approved_photos,
           (SELECT count(*) FROM photos ph WHERE ph.property_id = p.id AND ph.status = 'pending') AS pending_photos,
           coalesce((SELECT b.eligible FROM safe_stay_badge b WHERE b.property_id = p.id), false) AS badge
    FROM properties p JOIN operators o ON o.id = p.operator_id"""


@router.get("/listings", response_model=AdminListingPage)
def admin_listings(state: Literal["listed", "unlisted", "suspended"] = "listed",
                   q: str | None = Query(default=None, max_length=60, description="Part of the PG name"),
                   page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("listings.moderate")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    scope = f"listings:{state}:{q or ''}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        LISTING_SELECT + f"""
        WHERE {LISTING_STATES[state]} AND (%(q)s::text IS NULL OR p.name ILIKE '%%' || %(q)s || '%%')
          AND (%(a)s::timestamptz IS NULL OR (p.created_at, p.id) < (%(a)s, %(i)s::uuid))
        ORDER BY p.created_at DESC, p.id DESC LIMIT %(n)s""",
        _keyset(after) | {"q": (q or "").strip() or None, "n": page.limit + 1}).fetchall()
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["created_at"].isoformat(), str(r["id"])])


@router.post("/properties/{property_id}/suspend", response_model=AdminListing)
def suspend_listing(property_id: UUID, body: ReasonIn, user: CurrentUser = Depends(require("listings.moderate")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Takes a listing out of search (e.g. fake photos, safety complaint). The owner is told why and
    cannot list it again until a moderator reinstates it. Existing bookings are not touched."""
    row = conn.execute(
        """UPDATE properties SET listed = false, suspended_at = now(), suspended_by = %s, suspension_reason = %s,
                  updated_at = now() WHERE id = %s AND suspended_at IS NULL RETURNING id, name""",
        (user.id, body.reason.strip(), property_id)).fetchone()
    if row is None:
        if conn.execute("SELECT 1 FROM properties WHERE id = %s", (property_id,)).fetchone():
            raise ApiError(409, "listing_suspended")
        raise ApiError(404, "property_not_found")
    rq.tell_owners(conn, property_id, "listing.suspended", {"property": row["name"], "reason": body.reason.strip()},
                   dedupe=f"property:{property_id}:suspended:{datetime.now().isoformat(timespec='minutes')}")
    audit(conn, user.id, "property.suspend", "property", str(property_id), {"reason": body.reason})
    return conn.execute(LISTING_SELECT + " WHERE p.id = %s", (property_id,)).fetchone()


@router.post("/properties/{property_id}/reinstate", response_model=AdminListing)
def reinstate_listing(property_id: UUID, user: CurrentUser = Depends(require("listings.moderate")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Lifts a suspension. The listing stays unlisted until the owner publishes it again."""
    row = conn.execute(
        """UPDATE properties SET suspended_at = NULL, suspended_by = NULL, suspension_reason = NULL,
                  updated_at = now() WHERE id = %s AND suspended_at IS NOT NULL RETURNING id""",
        (property_id,)).fetchone()
    if row is None:
        raise ApiError(404, "property_not_found")
    audit(conn, user.id, "property.reinstate", "property", str(property_id))
    return conn.execute(LISTING_SELECT + " WHERE p.id = %s", (property_id,)).fetchone()


# --- bookings & disputes ---------------------------------------------------------------------------

BookingStatus = Literal["requested", "accepted", "confirmed", "moved_in", "moved_out", "declined", "expired",
                        "cancelled"]


class AdminBooking(BaseModel):
    id: UUID
    ref: str = Field(description="Readable booking reference (BK-), as the tenant and owner see it")
    property: str
    status: BookingStatus
    tenant_name: str = Field(description="As shared with the owner (personal data; this list is audit-logged)")
    move_in_date: date
    rent_paise: int
    booking_amount_paise: int
    payment_status: str | None
    open_dispute: bool
    created_at: datetime


class AdminBookingPage(Page[AdminBooking]):
    pass


BOOKING_SELECT = """
    SELECT b.id, b.ref, p.name AS property, b.status::text AS status, b.tenant_name, b.move_in_date, b.rent_paise,
           b.booking_amount_paise, b.created_at,
           (SELECT o.status FROM payment_orders o WHERE o.booking_id = b.id ORDER BY o.created_at DESC LIMIT 1)
               AS payment_status,
           EXISTS (SELECT 1 FROM disputes d WHERE d.booking_id = b.id AND d.status = 'open') AS open_dispute
    FROM bookings b JOIN properties p ON p.id = b.property_id"""


@router.get("/bookings", response_model=AdminBookingPage)
def admin_bookings(status: BookingStatus | None = None, booking_id: UUID | None = None,
                   ref: str | None = Query(default=None, pattern=r"^BK-[2-9A-HJ-NP-Z]{6}$"),
                   page: PageParams = Depends(page_params),
                   user: CurrentUser = Depends(require("bookings.support")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Newest first; filter by status or find one booking by its reference (BK-, as quoted by a tenant or owner)
    or id. Finance sees it too, to cancel bookings whose booking amount is paid."""
    scope = f"admin_bookings:{status or ''}:{booking_id or ''}:{ref or ''}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        BOOKING_SELECT + """
        WHERE (%(s)s::booking_status IS NULL OR b.status = %(s)s) AND (%(b)s::uuid IS NULL OR b.id = %(b)s)
          AND (%(ref)s::text IS NULL OR b.ref = %(ref)s)
          AND (%(a)s::timestamptz IS NULL OR (b.created_at, b.id) < (%(a)s, %(i)s::uuid))
        ORDER BY b.created_at DESC, b.id DESC LIMIT %(n)s""",
        _keyset(after) | {"s": status, "b": booking_id, "ref": ref, "n": page.limit + 1}).fetchall()
    audit(conn, user.id, "admin.bookings.list", "booking", str(booking_id) if booking_id else None,
          {"status": status or "", "rows": min(len(rows), page.limit)})
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["created_at"].isoformat(), str(r["id"])])


REFUNDABLE_ORDER = ["created", "pending", "paid"]  # an order that is, or may still become, money to refund


@router.post("/bookings/{booking_id}/cancel", response_model=AdminBooking)
def admin_cancel_booking(booking_id: UUID, body: ReasonIn, user: CurrentUser = Depends(require("bookings.support")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Cancel an open booking (e.g. the PG cannot honour it). The hold is released and the tenant is told
    why. Support cancels unpaid bookings only; once a booking amount is paid or being paid (a refund would
    follow), finance or a platform admin must do it, and the amount is refunded in full."""
    booking = conn.execute("SELECT * FROM bookings WHERE id = %s FOR UPDATE", (booking_id,)).fetchone()
    if booking is None:
        raise ApiError(404, "request_not_found")
    refundable = conn.execute(
        "SELECT EXISTS (SELECT 1 FROM payment_orders WHERE booking_id = %s AND status::text = ANY(%s)) AS r",
        (booking_id, REFUNDABLE_ORDER)).fetchone()["r"]
    if not user.can(perm.PAYMENTS_REFUND if refundable else perm.BOOKINGS_CANCEL):
        raise ApiError(403, "forbidden", "A paid booking amount means a refund: finance or an admin cancels it"
                       if refundable else None)
    rq.cancel_booking(conn, user.id, booking, body.reason.strip(), "system")
    pay.on_booking_closed(conn, booking_id, "system", user.id)
    audit(conn, user.id, "booking.cancel", "booking", str(booking_id),
          {"reason": body.reason, "by": user.role, "refund": refundable})
    return conn.execute(BOOKING_SELECT + " WHERE b.id = %s", (booking_id,)).fetchone()


class AdminDispute(Dispute):
    tenant_name: str | None = Field(description="Null for a problem with a rent or deposit payment")
    booking_status: BookingStatus | None


_ADMIN_DISPUTE = """SELECT d.id, d.booking_id, p.name AS property, d.kind, d.description, d.status, d.resolution,
                           d.created_at, d.resolved_at, o.ref AS payment_ref, d.upi_ref, b.tenant_name,
                           b.status::text AS booking_status """ + DISPUTE_FROM


class AdminDisputePage(Page[AdminDispute]):
    pass


@router.get("/disputes", response_model=AdminDisputePage)
def admin_disputes(state: Literal["open", "resolved"] = "open", page: PageParams = Depends(page_params),
                   user: CurrentUser = Depends(require("disputes.resolve")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    scope = f"disputes:{state}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        _ADMIN_DISPUTE + """
           WHERE d.status = %(st)s AND (%(a)s::timestamptz IS NULL OR (d.created_at, d.id) > (%(a)s, %(i)s::uuid))
           ORDER BY d.created_at, d.id LIMIT %(n)s""", _keyset(after) | {"st": state, "n": page.limit + 1}).fetchall()
    audit(conn, user.id, "admin.disputes.list", "dispute", None, {"state": state})
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["created_at"].isoformat(), str(r["id"])])


class ResolutionIn(BaseModel):
    resolution: str = Field(min_length=5, max_length=1000, description="What was done; shown to the tenant")


@router.post("/disputes/{dispute_id}/resolve", response_model=AdminDispute)
def resolve_dispute(dispute_id: UUID, body: ResolutionIn, user: CurrentUser = Depends(require("disputes.resolve")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = conn.execute(
        """UPDATE disputes SET status = 'resolved', resolution = %s, resolved_by = %s, resolved_at = now()
           WHERE id = %s AND status = 'open' RETURNING raised_by, booking_id""",
        (body.resolution.strip(), user.id, dispute_id)).fetchone()
    if row is None:
        raise ApiError(404, "dispute_not_found")
    out = conn.execute(
        _ADMIN_DISPUTE + " WHERE d.id = %s", (dispute_id,)).fetchone()
    resolution = body.resolution.strip()[:300]
    if out["kind"] == "upi_payment":  # names the PY-; the app shows these answers from UPI PR 4
        rq._send(conn, row["raised_by"], "upi.problem_resolved",
                 {"property": out["property"], "ref": out["payment_ref"], "resolution": resolution},
                 dedupe=f"dispute:{dispute_id}:resolved")
    else:
        rq._send(conn, row["raised_by"], "dispute.resolved", {"property": out["property"], "resolution": resolution},
                 dedupe=f"dispute:{dispute_id}:resolved")
    audit(conn, user.id, "dispute.resolve", "dispute", str(dispute_id))
    return out


# --- finance -------------------------------------------------------------------------------------

class FinanceSummary(BaseModel):
    paid_30d_paise: int
    paid_30d_count: int
    refunded_30d_paise: int
    orders_open: int
    orders_stuck: int
    refunds_open: int
    refunds_failed: int
    refunds_stuck: int = Field(description="Refunds still processing 30+ days after they were requested; "
                               "reconcile no longer asks the gateway about them, so someone must check by hand")
    refund_attempts_open: int
    accounts_pending: int
    accounts_active: int
    accounts_suspended: int
    transfers_retrying: int = Field(default=0, description="Owner transfers the gateway refused, waiting to be retried")
    transfers_stopped: int = Field(default=0, description="Owner transfers stopped after repeated refusals; support "
                                   "fixes the cause, then resumes them (retry_stopped_transfers)")
    provider: str = Field(description="PAYMENTS_PROVIDER for new orders")


@router.get("/finance/summary", response_model=FinanceSummary)
def finance_summary(user: CurrentUser = Depends(require("finance.read")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = conn.execute(
        """SELECT
             coalesce((SELECT sum(amount_paise) FROM payment_orders WHERE status IN ('paid', 'refunded')
                       AND payment_method = 'gateway'
                       AND paid_at > now() - interval '30 days'), 0)::bigint AS paid_30d_paise,
             (SELECT count(*) FROM payment_orders WHERE status IN ('paid', 'refunded') AND payment_method = 'gateway'
                  AND paid_at > now() - interval '30 days') AS paid_30d_count,
             coalesce((SELECT sum(amount_paise) FROM refunds WHERE status = 'processed'
                       AND updated_at > now() - interval '30 days'), 0)::bigint AS refunded_30d_paise,
             (SELECT count(*) FROM payment_orders WHERE status IN ('created', 'pending')
                  AND payment_method = 'gateway') AS orders_open,
             (SELECT count(*) FROM payment_orders WHERE status IN ('created', 'pending')
                  AND provider_order_id IS NOT NULL AND created_at < now() - interval '1 hour'
                  AND created_at > now() - interval '3 days') AS orders_stuck,
             (SELECT count(*) FROM refunds WHERE status IN ('requested', 'processing')) AS refunds_open,
             (SELECT count(*) FROM refunds WHERE status = 'failed') AS refunds_failed,
             (SELECT count(*) FROM refunds WHERE status = 'processing'
                  AND created_at < now() - interval '30 days') AS refunds_stuck,
             (SELECT count(*) FROM refund_attempts WHERE resolved_at IS NULL) AS refund_attempts_open,
             (SELECT count(*) FROM payment_accounts WHERE status = 'pending') AS accounts_pending,
             (SELECT count(*) FROM payment_accounts WHERE status = 'active') AS accounts_active,
             (SELECT count(*) FROM payment_accounts WHERE status = 'suspended') AS accounts_suspended,
             (SELECT count(*) FROM gateway_transfers WHERE status = 'due' AND stopped_at IS NULL
                  AND failures > 0) AS transfers_retrying,
             (SELECT count(*) FROM gateway_transfers WHERE status = 'due'
                  AND stopped_at IS NOT NULL) AS transfers_stopped""").fetchone()
    return row | {"provider": settings.payments_provider}


class ReconcileResult(BaseModel):
    checked: int
    applied: int
    expired: int
    refunds_recorded: int
    refunds_retried: int
    refunds_settled: int = Field(description="Processing refunds whose outcome was fetched from the gateway")


@router.post("/finance/reconcile", response_model=ReconcileResult)
def run_reconciliation(user: CurrentUser = Depends(require("finance.reconcile")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Runs the worker's reconciliation now (it also runs every 5 minutes)."""
    counts = pay.reconcile(conn)
    audit(conn, user.id, "payments.reconcile", "payment_order", None, counts)
    return counts


class RetryStoppedResult(BaseModel):
    resumed: int = Field(description="Stopped owner transfers handed back to the worker (sent within a minute)")


@router.post("/finance/transfers/retry-stopped", response_model=RetryStoppedResult)
def retry_stopped_transfers(user: CurrentUser = Depends(require("finance.reconcile")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Resumes owner transfers the worker stopped after repeated gateway refusals (migration 091), once support has
    fixed the cause (for example the owner's linked account). Resumes all of them; each gets a fresh set of tries, so
    one whose cause is still there stops (and alarms) again after about 4 hours."""
    resumed = conn.execute("""UPDATE gateway_transfers SET stopped_at = NULL, next_try_at = NULL, failures = 0
                              WHERE status = 'due' AND stopped_at IS NOT NULL""").rowcount
    audit(conn, user.id, "payments.transfers_resumed", "gateway_transfer", None, {"resumed": resumed})
    return {"resumed": resumed}


class AdminPayment(BaseModel):
    reference: str = Field(description="The ng_ reference (refund actions use it); never shown")
    ref: str = Field(description="Readable payment reference (PY-), shown and searched")
    refund_ref: str | None = Field(default=None, description="The latest refund's readable reference (RF-)")
    property: str
    operator: str
    purpose: str
    amount_paise: int
    platform_fee_paise: int
    provider: str
    status: str
    refund_status: str | None
    created_at: datetime
    paid_at: datetime | None


class AdminPaymentPage(Page[AdminPayment]):
    pass


@router.get("/payments", response_model=AdminPaymentPage)
def admin_payments(status: Literal["created", "pending", "paid", "failed", "expired", "refunded"] | None = None,
                   reference: str | None = Query(default=None, pattern=r"^ng_[0-9a-f]{24}$"),
                   ref: str | None = Query(default=None, pattern=r"^PY-[2-9A-HJ-NP-Z]{6}$"),
                   page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("finance.read")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Online payments, newest first. No payer details: amounts, references and statuses only."""
    scope = f"admin_payments:{status or ''}:{reference or ''}:{ref or ''}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        """SELECT o.reference, o.ref, p.name AS property, op.name AS operator, o.purpose::text AS purpose,
                  o.amount_paise, o.platform_fee_paise, o.provider, o.status, o.created_at, o.paid_at,
                  rf.status AS refund_status, rf.ref AS refund_ref, o.id
           FROM payment_orders o JOIN properties p ON p.id = o.property_id JOIN operators op ON op.id = o.operator_id
           LEFT JOIN LATERAL (SELECT status, ref FROM refunds WHERE payment_order_id = o.id
                              ORDER BY created_at DESC LIMIT 1) rf ON true
           WHERE o.payment_method = 'gateway'  -- Pay by UPI went straight to the owner (ADR 0034)
             AND (%(s)s::text IS NULL OR o.status::text = %(s)s) AND (%(r)s::text IS NULL OR o.reference = %(r)s)
             AND (%(ref)s::text IS NULL OR o.ref = %(ref)s)
             AND (%(a)s::timestamptz IS NULL OR (o.created_at, o.id) < (%(a)s, %(i)s::uuid))
           ORDER BY o.created_at DESC, o.id DESC LIMIT %(n)s""",
        _keyset(after) | {"s": status, "r": reference, "ref": ref, "n": page.limit + 1}).fetchall()
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["created_at"].isoformat(), str(r["id"])])


class OperatorAccount(BaseModel):
    operator_id: UUID
    operator: str
    properties: int
    provider: str | None
    provider_account_id: str | None
    status: Literal["pending", "active", "suspended"] | None = Field(description="Null: no account linked yet")
    bank_last4: str | None
    updated_at: datetime | None
    change_waiting: bool = Field(description="A change of the account waits for the owner's code or a second admin")


@router.get("/payment-accounts", response_model=list[OperatorAccount])
def payment_accounts(q: str | None = Query(default=None, max_length=60),
                     user: CurrentUser = Depends(require("finance.read")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Operators and the gateway account their payments settle to (link one with PUT
    /v1/admin/operators/{operator_id}/payment-account)."""
    return conn.execute(
        """SELECT o.id AS operator_id, o.name AS operator,
                  (SELECT count(*) FROM properties p WHERE p.operator_id = o.id) AS properties,
                  a.provider, a.provider_account_id, a.status, a.bank_last4, a.updated_at,
                  EXISTS (SELECT 1 FROM payment_account_changes c WHERE c.operator_id = o.id
                            AND c.state = 'waiting') AS change_waiting
           FROM operators o LEFT JOIN payment_accounts a ON a.operator_id = o.id AND a.provider <> 'simulated'
           WHERE %(q)s::text IS NULL OR o.name ILIKE '%%' || %(q)s || '%%'
           ORDER BY (a.status = 'active') NULLS FIRST, o.name LIMIT 200""",
        {"q": (q or "").strip() or None}).fetchall()


# --- message templates -----------------------------------------------------------------------------

class TemplateRow(BaseModel):
    event_key: str
    channel: str
    language: Language
    kind: str
    provider_template_id: str | None
    needs_registration: bool = Field(description="Still a PLACEHOLDER id: register it with the provider")
    body: str
    variables: list[str]
    category: str
    priority: str
    active: bool
    sent_30d: int
    failed_30d: int


@router.get("/templates", response_model=list[TemplateRow])
def message_templates(event: str | None = Query(default=None, max_length=60),
                      user: CurrentUser = Depends(require("templates.read")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The template registry: every (event, channel, language) with its provider id and recent delivery."""
    return conn.execute(
        """SELECT t.event_key, t.channel::text AS channel, t.language, t.kind, t.provider_template_id,
                  coalesce(t.provider_template_id LIKE 'PLACEHOLDER%%', t.kind = 'template' AND t.channel <> 'email_ses'
                           AND t.channel <> 'push_expo') AS needs_registration,
                  t.body, t.variables, t.category, t.priority, t.active,
                  count(o.id) FILTER (WHERE o.status = 'sent') AS sent_30d,
                  count(o.id) FILTER (WHERE o.status = 'failed') AS failed_30d
           FROM notification_templates t
           LEFT JOIN notifications_outbox o ON o.template_id = t.id AND o.created_at > now() - interval '30 days'
           WHERE %(e)s::text IS NULL OR t.event_key LIKE %(e)s || '%%'
           GROUP BY t.id ORDER BY t.event_key, t.channel, t.language""",
        {"e": (event or "").strip() or None}).fetchall()


# --- integrations ----------------------------------------------------------------------------------

class IntegrationStatus(BaseModel):
    service: str
    adapter: str = Field(description="Configured adapter (or the one that recorded events)")
    configured: bool
    last_success_at: datetime | None
    last_failure_at: datetime | None
    last_failure_code: str | None
    failures_24h: int
    sent_24h: int | None = Field(description="Messages delivered in 24 h (messaging channels only)")
    failed_24h: int | None


CHANNELS = {"sms": "sms_dlt", "whatsapp": "whatsapp", "email": "email_ses", "push": "push_expo"}


def _configured() -> dict[str, tuple[str, bool]]:
    s = settings
    return {
        "sms": (s.sms_adapter, s.sms_adapter != "log"),
        "whatsapp": (s.whatsapp_adapter, s.whatsapp_adapter != "log"),
        "email": (s.email_adapter, s.email_adapter not in ("log", "smtp")),
        "push": (s.push_adapter, s.push_adapter != "log"),
        "maps": (s.maps_provider, s.maps_provider not in ("simulated", "none")),
        "payments": (s.payments_provider, s.payments_provider in ("razorpay", "cashfree")),
    }


@router.get("/integrations", response_model=list[IntegrationStatus])
def integrations(user: CurrentUser = Depends(require("integrations.manage")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Every external service: which adapter is configured, last success and failure (error codes
    only), and for messaging the last 24 h of deliveries. `configured = false` means a dev adapter."""
    out = []
    for service, (adapter, configured) in _configured().items():
        events = conn.execute(
            """SELECT max(at) FILTER (WHERE ok) AS last_success_at, max(at) FILTER (WHERE NOT ok) AS last_failure_at,
                      count(*) FILTER (WHERE NOT ok AND at > now() - interval '24 hours') AS failures_24h,
                      (SELECT code FROM integration_events WHERE service = %(s)s AND NOT ok
                       ORDER BY at DESC LIMIT 1) AS last_failure_code
               FROM integration_events WHERE service = %(s)s""", {"s": service}).fetchone()
        delivery = {"sent_24h": None, "failed_24h": None}
        if service in CHANNELS:
            delivery = conn.execute(
                # QA allowlist mode marks a message to someone not on the list "sent" without sending it
                # (provider id allowlist-skipped-…): not a delivery.
                """SELECT count(*) FILTER (
                              WHERE status = 'sent'
                                AND coalesce(provider_message_id, '') NOT LIKE 'allowlist-skipped-%%') AS sent_24h,
                          count(*) FILTER (WHERE status = 'failed') AS failed_24h
                   FROM notifications_outbox WHERE channel = %s AND created_at > now() - interval '24 hours'""",
                (CHANNELS[service],)).fetchone()
            last_sent = conn.execute("""SELECT max(sent_at) AS at FROM notifications_outbox
                                        WHERE channel = %s AND status = 'sent'
                                          AND coalesce(provider_message_id, '') NOT LIKE 'allowlist-skipped-%%'""",
                                     (CHANNELS[service],)).fetchone()
            if last_sent["at"] and (events["last_success_at"] is None or last_sent["at"] > events["last_success_at"]):
                events = events | {"last_success_at": last_sent["at"]}
        out.append({"service": service, "adapter": adapter, "configured": configured, **events, **delivery})
    return out


class SmsTemplateCount(BaseModel):
    event_key: str = Field(description="Which message, e.g. auth.otp")
    count: int
    cost_paise: int


class SmsDay(BaseModel):
    day: date = Field(description="IST date the SMS were sent")
    count: int
    cost_paise: int
    by_template: list[SmsTemplateCount]


class SmsUsage(BaseModel):
    cost_per_sms_paise: int = Field(description="SMS_COST_PAISE (default 25 = ₹0.25)")
    days: list[SmsDay] = Field(description="Newest first; days with no SMS are left out")
    count: int
    cost_paise: int


@router.get("/sms-usage", response_model=SmsUsage)
def sms_usage(days: int = Query(default=14, ge=1, le=90), user: CurrentUser = Depends(require("platform.overview")),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """SMS sent per day (IST) and per message, with what they cost at SMS_COST_PAISE each. Counts only: no
    numbers, no text. Shows where codes are still costing money after password login (2026-12-05)."""
    price = settings.sms_cost_paise
    rows = conn.execute(
        """SELECT (sent_at AT TIME ZONE 'Asia/Kolkata')::date AS day, event_key, count(*) AS n
           FROM notifications_outbox
           WHERE channel = 'sms_dlt' AND status = 'sent'
             AND sent_at >= ((now() AT TIME ZONE 'Asia/Kolkata')::date - (%s - 1)) AT TIME ZONE 'Asia/Kolkata'
           GROUP BY 1, 2 ORDER BY 1 DESC, 3 DESC, 2""", (days,)).fetchall()
    by_day: dict[date, list[SmsTemplateCount]] = {}
    for r in rows:
        by_day.setdefault(r["day"], []).append(
            SmsTemplateCount(event_key=r["event_key"], count=r["n"], cost_paise=r["n"] * price))
    out = [SmsDay(day=d, count=sum(t.count for t in ts), cost_paise=sum(t.cost_paise for t in ts), by_template=ts)
           for d, ts in by_day.items()]
    total = sum(d.count for d in out)
    return SmsUsage(cost_per_sms_paise=price, days=out, count=total, cost_paise=total * price)


class TestSendIn(BaseModel):
    channel: Literal["sms", "whatsapp", "email", "push"]


class TestSendResult(BaseModel):
    queued: int = Field(description="Outbox rows queued; the worker sends them within a minute")
    to: str = Field(description="Where it goes: always the signed-in admin's own phone or email (masked)")


@router.post("/integrations/test", response_model=TestSendResult)
def send_test_message(body: TestSendIn, user: CurrentUser = Depends(require("integrations.manage")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Sends the 'integration.test' message to YOU (never to anyone else) through one channel."""
    me = conn.execute("""SELECT phone, CASE WHEN email_verified_at IS NOT NULL THEN email END AS email, language
                         FROM users WHERE id = %s""", (user.id,)).fetchone()
    if body.channel == "email" and not me["email"]:
        raise ApiError(409, "test_send_unavailable", "Add an email address to your account first")
    if body.channel == "push" and not conn.execute(
            "SELECT 1 FROM live_push_tokens WHERE user_id = %s", (user.id,)).fetchone():
        raise ApiError(409, "test_send_unavailable", "Sign in to the NivasGo app on your phone first")
    ids = notify(conn, event_key="integration.test", channels=[CHANNELS[body.channel]], language=me["language"],
                 variables={} if body.channel == "push" else {"channel": body.channel}, user_id=user.id,
                 to_phone=me["phone"], to_email=me["email"])
    audit(conn, user.id, "integration.test", "integration", body.channel)
    to = (f"{me['email'][:2]}…@{me['email'].split('@')[-1]}" if body.channel == "email"
          else "your app" if body.channel == "push" else f"••••{me['phone'][-4:]}")
    return {"queued": len(ids), "to": to}


# --- feature flags ---------------------------------------------------------------------------------

class FeatureFlag(BaseModel):
    key: str
    enabled: bool
    description: str
    updated_at: datetime


class FlagIn(BaseModel):
    enabled: bool
    reason: str = Field(min_length=5, max_length=200, description="Why (kept in the audit log)")


@router.get("/flags", response_model=list[FeatureFlag])
def feature_flags(user: CurrentUser = Depends(require("platform.overview")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return conn.execute("SELECT key, enabled, description, updated_at FROM feature_flags ORDER BY key").fetchall()


@router.put("/flags/{key}", response_model=FeatureFlag)
def set_feature_flag(key: str, body: FlagIn, user: CurrentUser = Depends(require("flags.set")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = conn.execute(
        """UPDATE feature_flags SET enabled = %s, updated_by = %s, updated_at = now() WHERE key = %s
           RETURNING key, enabled, description, updated_at""", (body.enabled, user.id, key)).fetchone()
    if row is None:
        raise ApiError(404, "flag_not_found")
    audit(conn, user.id, "flag.set", "feature_flag", key, {"enabled": body.enabled, "reason": body.reason})
    return row


# --- audit log ------------------------------------------------------------------------------------

class AuditEntry(BaseModel):
    id: int
    at: datetime
    actor_id: UUID | None
    actor: str | None = Field(description="Name and last 4 digits, or 'system'")
    action: str
    entity: str
    entity_id: str | None = Field(description="For links and filters only; never shown")
    entity_ref: str | None = Field(description="What the page shows for the entity: its readable reference "
                                               "(BK-, VS-, PY-, RF-, MI-, REQ-n) or one derived from its id (ID-)")
    detail: dict[str, str | int | bool | None] = Field(description="For display: ids and hashes shortened")


class AuditPage(Page[AuditEntry]):
    pass


@router.get("/audit", response_model=AuditPage)
def audit_log(action: str | None = Query(default=None, max_length=60, description="Prefix, e.g. 'payment.'"),
              entity: str | None = Query(default=None, max_length=40),
              entity_id: str | None = Query(default=None, max_length=80),
              actor_id: UUID | None = None,
              page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("audit.read")),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Newest first. Viewing the audit log is itself logged."""
    scope = f"audit:{action or ''}:{entity or ''}:{entity_id or ''}:{actor_id or ''}"
    after = decode_cursor(page.cursor, scope=scope)
    rows = conn.execute(
        """SELECT a.id, a.at, a.actor_id, a.action, a.entity, a.entity_id, a.detail,
                  CASE WHEN a.actor_id IS NULL THEN 'system'
                       ELSE coalesce(u.name, 'User') || ' ••' || coalesce(right(u.phone, 4), '––') END AS actor
           FROM audit_log a LEFT JOIN users u ON u.id = a.actor_id
           WHERE (%(ac)s::text IS NULL OR a.action LIKE %(ac)s || '%%')
             AND (%(en)s::text IS NULL OR a.entity = %(en)s) AND (%(ei)s::text IS NULL OR a.entity_id = %(ei)s)
             AND (%(ai)s::uuid IS NULL OR a.actor_id = %(ai)s)
             AND (%(after)s::bigint IS NULL OR a.id < %(after)s)
           ORDER BY a.id DESC LIMIT %(n)s""",
        {"ac": action, "en": entity, "ei": entity_id, "ai": actor_id, "after": after[0] if after else None,
         "n": page.limit + 1}).fetchall()
    audit(conn, user.id, "audit.view", "audit_log", None,
          {"action": action or "", "entity": entity or "", "entity_id": entity_id or ""})
    stored = _entity_refs(conn, rows)
    for r in rows:  # detail is free-form JSON: flatten nested values to text for display
        derived = _DERIVED.get(r["entity"])
        r["entity_ref"] = stored.get((r["entity"], r["entity_id"])) or (
            refs.from_uuid(derived, UUID(r["entity_id"])) if derived and r["entity_id"]
            and _UUID_TEXT.match(r["entity_id"]) else _display_value(r["entity_id"]))
        r["detail"] = {k: _display_value(v if isinstance(v, (str, int, bool)) or v is None
                                         else json.dumps(v, default=str))
                       for k, v in (r["detail"] or {}).items()}
    return make_page(rows, page.limit, scope=scope, key=lambda r: [r["id"]])


# Entities with a stored readable reference (migration 034) and how to read it.
_REF_SQL = {
    "booking": "SELECT id::text AS id, ref FROM bookings WHERE id = ANY(%s::uuid[])",
    "visit": "SELECT id::text AS id, ref FROM visits WHERE id = ANY(%s::uuid[])",
    "payment_order": "SELECT id::text AS id, ref FROM payment_orders WHERE id = ANY(%s::uuid[])",
    "refund": "SELECT id::text AS id, ref FROM refunds WHERE id = ANY(%s::uuid[])",
    "stay": "SELECT id::text AS id, ref FROM stays WHERE id = ANY(%s::uuid[])",
    "authority_request": "SELECT id::text AS id, 'REQ-' || number AS ref FROM authority_requests "
                         "WHERE id = ANY(%s::uuid[])",
}
# Entities quoted by a derived reference elsewhere (authority PDF watermark, admin malware email).
_DERIVED = {"authority_export": "EX", "upload": "UP"}
_UUID_TEXT = re.compile(r"^[0-9a-fA-F]{8}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{4}-[0-9a-fA-F]{12}$")
_HEXISH = re.compile(r"^(?:[a-z]{2,4}_)?[0-9a-fA-F]{12,}$")  # ng_ references, sha256 digests, tokens


def _entity_refs(conn: psycopg.Connection, rows: list[dict]) -> dict[tuple[str, str], str]:
    found: dict[tuple[str, str], str] = {}
    for entity, sql in _REF_SQL.items():
        ids = sorted({r["entity_id"] for r in rows if r["entity"] == entity and r["entity_id"]
                      and _UUID_TEXT.match(r["entity_id"])})
        if ids:
            found |= {(entity, r["id"]): r["ref"] for r in conn.execute(sql, (ids,)).fetchall()}
    return found


def _display_value(v):
    """No raw ids or hex on an admin screen: a uuid becomes ID-XXXXXX (stable, derived from it), a hash or
    hex reference shows only its last 4 characters."""
    if isinstance(v, str) and _UUID_TEXT.match(v):
        return refs.from_uuid("ID", UUID(v))
    if isinstance(v, str) and _HEXISH.match(v):
        return f"…{v[-4:]}"
    return v


# --- users & data requests -----------------------------------------------------------------------

class AdminUser(BaseModel):
    id: UUID
    phone: str | None
    name: str | None
    email: str | None
    email_verified: bool
    language: str
    active: bool
    erased_at: datetime | None
    created_at: datetime
    last_login_at: datetime | None
    roles: list[str]
    bookings: int
    reviews: int
    open_sessions: int


USER_SELECT = """
    SELECT u.id, u.phone, u.name, u.email, u.email_verified_at IS NOT NULL AS email_verified,
           u.language, u.active, u.erased_at, u.created_at, u.last_login_at,
           coalesce((SELECT array_agg(DISTINCT g.role::text) FROM role_grants g
                     WHERE g.user_id = u.id AND g.revoked_at IS NULL), '{}') AS roles,
           (SELECT count(*) FROM bookings b WHERE b.tenant_user_id = u.id) AS bookings,
           (SELECT count(*) FROM reviews r WHERE r.author_user_id = u.id) AS reviews,
           (SELECT count(*) FROM auth_sessions s WHERE s.user_id = u.id AND s.revoked_at IS NULL
                AND s.expires_at > now()) AS open_sessions
    FROM users u"""


USER_LOOKUPS_PER_ADMIN = (60, 3600)


class FindUserIn(BaseModel):
    """Exactly one of phone or email. In the body, never in a URL (no personal data in URLs or access logs)."""
    phone: str | None = Field(default=None, pattern=r"^\+[1-9][0-9]{7,14}$", description="Exact phone number, E.164")
    email: str | None = Field(default=None, max_length=254, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$",
                              description="Exact email address (any case)")


@router.post("/users/find", response_model=list[AdminUser])
def find_user(body: FindUserIn, user: CurrentUser = Depends(require("users.read")),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Look a person up by their exact phone number or exact email (no browsing or partial search). An
    email matches a verified address or one waiting for verification. Logged, and rate limited per admin (429
    rate_limited) so it can't be used to sweep through numbers or addresses. A POST: the phone or email is
    never part of a URL."""
    phone, email = body.phone, body.email
    if (phone is None) == (email is None):
        raise ApiError(422, "validation_failed", "Give an exact phone number or email")
    ratelimit.hit(conn, "admin_user_lookup", str(user.id), USER_LOOKUPS_PER_ADMIN)
    if phone:
        rows = conn.execute(USER_SELECT + " WHERE u.phone = %s", (phone,)).fetchall()
    else:
        rows = conn.execute(USER_SELECT + " WHERE u.email = %s ORDER BY u.email_verified_at IS NULL",
                            (email.strip().lower(),)).fetchall()
    audit(conn, user.id, "user.lookup", "user", str(rows[0]["id"]) if rows else None,
          {"found": bool(rows), "by": "phone" if phone else "email"})
    return rows


@router.get("/users/{user_id}", response_model=AdminUser)
def admin_user(user_id: UUID, user: CurrentUser = Depends(require("users.read")),
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    row = conn.execute(USER_SELECT + " WHERE u.id = %s", (user_id,)).fetchone()
    if row is None:
        raise ApiError(404, "user_not_found")
    audit(conn, user.id, "user.read", "user", str(user_id))
    return row


class ActiveIn(BaseModel):
    active: bool
    reason: str = Field(min_length=5, max_length=300)


@router.put("/users/{user_id}/active", response_model=AdminUser)
def set_user_active(user_id: UUID, body: ActiveIn, user: CurrentUser = Depends(require("users.manage")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Blocks (or unblocks) a login, e.g. for abuse. Blocking ends every session at once."""
    from app.security.tokens import revoke_user_sessions
    if user_id == user.id:
        raise ApiError(409, "conflict", "You cannot block yourself")
    row = conn.execute("UPDATE users SET active = %s WHERE id = %s AND erased_at IS NULL RETURNING id",
                       (body.active, user_id)).fetchone()
    if row is None:
        raise ApiError(404, "user_not_found")
    sessions = 0 if body.active else revoke_user_sessions(conn, user_id, "blocked_by_admin")
    audit(conn, user.id, "user.unblock" if body.active else "user.block", "user", str(user_id),
          {"reason": body.reason, "sessions_revoked": sessions})
    return conn.execute(USER_SELECT + " WHERE u.id = %s", (user_id,)).fetchone()


@router.get(
    "/users/{user_id}/export",
    response_class=Response,
    responses={200: {"description": "JSON file: everything NivasGo holds about this person",
                     "content": {"application/json": {"schema": {"type": "string", "format": "binary"}}}}},
)
def export_user_data(user_id: UUID,
                     request_id: UUID = Query(description="The open data request this export answers"),
                     user: CurrentUser = Depends(require("users.export")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A copy of someone else's data, only against their open data request (recorded by support with how
    their identity was confirmed). Answering an export request closes it. Logged with the request id."""
    req = conn.execute("SELECT * FROM data_requests WHERE id = %s AND user_id = %s FOR UPDATE",
                       (request_id, user_id)).fetchone()
    if req is None:
        raise ApiError(404, "data_request_not_found")
    if req["status"] != "requested":
        raise ApiError(409, "data_request_closed")
    data = build_export(conn, user_id)
    if req["kind"] == "export":
        conn.execute(
            """UPDATE data_requests SET status = 'completed', handled_by = %s, closed_at = now(),
                   outcome = 'A copy of your data was sent through the channel you confirmed.'
               WHERE id = %s""", (user.id, request_id))
    audit(conn, user.id, "data.export", "user", str(user_id), {"by": "admin", "request_id": str(request_id)})
    return Response(json.dumps(data, ensure_ascii=False, indent=2, default=str), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="nivasgo-data.json"',
                             "Cache-Control": "no-store"})


class AdminDataRequest(BaseModel):
    id: UUID
    user_id: UUID
    kind: Literal["export", "erasure"]
    status: Literal["requested", "completed", "rejected"]
    channel: Literal["app", "outside"] = Field(description="app: from their account; outside: recorded by support")
    identity_check: str | None = Field(description="How the requester's identity was confirmed (outside requests)")
    reason: str | None
    outcome: str | None
    requested_at: datetime
    due_by: datetime
    closed_at: datetime | None
    blockers: list[Literal["open_visit", "open_booking", "active_role", "payment_in_progress", "open_dispute"]] = \
        Field(description="Why erasure cannot happen yet (open erasure requests only)")


class AdminDataRequestPage(Page[AdminDataRequest]):
    pass


ADMIN_REQUEST_COLUMNS = f"user_id, channel, identity_check, {DATA_REQUEST_COLUMNS}"


class OutsideRequestIn(BaseModel):
    user_id: UUID
    kind: Literal["export", "erasure"]
    identity_check: str = Field(min_length=5, max_length=300,
                                description="How the requester's identity was confirmed, e.g. a call back to "
                                            "the registered phone")
    reason: str | None = Field(default=None, max_length=500, description="The requester's own words (optional)")


@router.post("/data-requests", status_code=201, response_model=AdminDataRequest)
def record_data_request(body: OutsideRequestIn, user: CurrentUser = Depends(require("data_requests.manage")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Record a request that came by email or letter, once the requester's identity is confirmed. A platform
    admin then answers it (download for an export, or erasure)."""
    identity = body.identity_check.strip()
    if len(identity) < 5:
        raise ApiError(422, "validation_failed", "Say how the requester's identity was confirmed")
    if not conn.execute("SELECT 1 FROM users WHERE id = %s AND erased_at IS NULL", (body.user_id,)).fetchone():
        raise ApiError(404, "user_not_found")
    row = conn.execute(
        f"""INSERT INTO data_requests (user_id, kind, reason, channel, identity_check, recorded_by)
            VALUES (%s, %s, %s, 'outside', %s, %s) ON CONFLICT DO NOTHING RETURNING {ADMIN_REQUEST_COLUMNS}""",
        (body.user_id, body.kind, (body.reason or "").strip() or None, identity, user.id)).fetchone()
    if row is None:
        raise ApiError(409, "data_request_exists")
    audit(conn, user.id, "data_request.recorded", "data_request", str(row["id"]),
          {"kind": body.kind, "user_id": str(body.user_id)})
    return row | {"blockers": erasure_blockers(conn, body.user_id) if body.kind == "erasure" else []}


@router.get("/data-requests", response_model=AdminDataRequestPage)
def data_requests(state: Literal["requested", "closed"] = "requested", page: PageParams = Depends(page_params),
                  user: CurrentUser = Depends(require("data_requests.manage")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Erasure requests waiting (soonest due first), or closed requests of every kind (newest first)."""
    scope = f"data_requests:{state}"
    after = decode_cursor(page.cursor, scope=scope)
    if state == "requested":
        rows = conn.execute(
            f"""SELECT {ADMIN_REQUEST_COLUMNS} FROM data_requests WHERE status = 'requested'
                AND (%(a)s::timestamptz IS NULL OR (due_by, id) > (%(a)s, %(i)s::uuid))
                ORDER BY due_by, id LIMIT %(n)s""", _keyset(after) | {"n": page.limit + 1}).fetchall()
        key = lambda r: [r["due_by"].isoformat(), str(r["id"])]  # noqa: E731
    else:
        rows = conn.execute(
            f"""SELECT {ADMIN_REQUEST_COLUMNS} FROM data_requests WHERE status <> 'requested'
                AND (%(a)s::timestamptz IS NULL OR (closed_at, id) < (%(a)s, %(i)s::uuid))
                ORDER BY closed_at DESC, id DESC LIMIT %(n)s""", _keyset(after) | {"n": page.limit + 1}).fetchall()
        key = lambda r: [r["closed_at"].isoformat(), str(r["id"])]  # noqa: E731
    out = make_page(rows, page.limit, scope=scope, key=key)
    for r in out["items"]:
        r["blockers"] = erasure_blockers(conn, r["user_id"]) \
            if r["status"] == "requested" and r["kind"] == "erasure" else []
    return out


class CloseIn(BaseModel):
    action: Literal["erase", "reject"]
    outcome: str | None = Field(default=None, min_length=5, max_length=1000,
                                description="Required to reject: why (shown to the requester)")


@router.post("/data-requests/{request_id}/close", response_model=AdminDataRequest)
def close_data_request(request_id: UUID, body: CloseIn, user: CurrentUser = Depends(require("data_requests.close")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Carry out an erasure (refused while anything blocks it), or reject the request with a reason.
    The requester is told the outcome before their contact details are removed."""
    req = conn.execute("SELECT * FROM data_requests WHERE id = %s AND status = 'requested' FOR UPDATE",
                       (request_id,)).fetchone()
    if req is None:
        raise ApiError(404, "data_request_not_found")
    if body.action == "reject":
        if not body.outcome:
            raise ApiError(422, "validation_failed", "Give the reason (shown to the requester)")
        outcome, status = body.outcome.strip(), "rejected"
    else:
        blockers = erasure_blockers(conn, req["user_id"])
        if blockers:
            raise ApiError(409, "erasure_blocked", "Erasure is blocked: " + ", ".join(blockers))
        outcome, status = "Your account and personal data were erased. " + KEPT_NOTE, "completed"
    # Tell them first: after erasure there is no phone or email left to reach them.
    farewell = f"data_request:{request_id}:closed"
    rq._send(conn, req["user_id"], "data_request.closed", {"outcome": outcome[:300]}, dedupe=farewell)
    row = conn.execute(
        f"""UPDATE data_requests SET status = %s, outcome = %s, handled_by = %s, closed_at = now()
            WHERE id = %s RETURNING {ADMIN_REQUEST_COLUMNS}""",
        (status, outcome, user.id, request_id)).fetchone()
    files: list = []
    if status == "completed":
        erase_user(conn, req["user_id"], user.id, files=files, keep_message=farewell)
    audit(conn, user.id, f"data_request.{status}", "data_request", str(request_id))
    conn.commit()  # files go only once the erasure is committed: a rollback never points rows at deleted files
    photo_edits.delete_files(files)
    return row | {"blockers": []}
