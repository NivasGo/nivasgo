"""Tenant side of data rights (DPDP Act) and disputes (docs/adr/0021).

- GET /me/data-export: a JSON file of everything NivasGo holds about you (recorded and audited).
- POST /me/data-requests: ask for erasure; a platform admin checks and carries it out.
- POST /bookings/{id}/disputes: report a problem with one of your bookings; support answers."""
import json
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from fastapi.responses import Response
from pydantic import BaseModel, Field

from app.auth import CurrentUser, audit, require
from app.db import get_conn
from app.errors import ApiError
from app.privacy import build_export
from app.security import reauth
from app.security.ratelimit import hit

router = APIRouter(tags=["privacy"])


class DataRequest(BaseModel):
    id: UUID
    kind: Literal["export", "erasure"]
    status: Literal["requested", "completed", "rejected"]
    reason: str | None
    outcome: str | None = Field(description="What was done, or why not (shown to the requester)")
    requested_at: datetime
    due_by: datetime
    closed_at: datetime | None


class ErasureIn(BaseModel):
    kind: Literal["erasure"] = "erasure"
    reason: str | None = Field(default=None, max_length=500, description="Optional, in your own words")


SELF_EXPORT_LIMIT = (5, 24 * 3600)  # downloads per user per day

DATA_REQUEST_COLUMNS = "id, kind, status, reason, outcome, requested_at, due_by, closed_at"


@router.get(
    "/me/data-export",
    response_class=Response,
    responses={200: {"description": "JSON file with everything NivasGo holds about you",
                     "content": {"application/json": {"schema": {"type": "string", "format": "binary"}}}}},
)
def export_my_data(user: CurrentUser = Depends(require("my_data.request")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Download a copy of your data (DPDP Act). Each download is recorded; at most 5 a day."""
    hit(conn, "data_export", str(user.id), SELF_EXPORT_LIMIT)
    data = build_export(conn, user.id)
    conn.execute(
        """INSERT INTO data_requests (user_id, kind, status, outcome, handled_by, closed_at)
           VALUES (%s, 'export', 'completed', 'Downloaded by you from your account.', %s, now())""",
        (user.id, user.id))
    audit(conn, user.id, "data.export", "user", str(user.id), {"by": "self"})
    return Response(json.dumps(data, ensure_ascii=False, indent=2, default=str), media_type="application/json",
                    headers={"Content-Disposition": 'attachment; filename="nivasgo-my-data.json"',
                             "Cache-Control": "no-store"})


@router.post("/me/data-requests", status_code=201, response_model=DataRequest)
def request_erasure(body: ErasureIn, user: CurrentUser = Depends(require("my_data.request")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Ask NivasGo to erase your account and personal data. Answered within 30 days. Needs a recent
    "Confirm it's you" (403 reauth_required)."""
    reauth.require_recent(conn, user)
    row = conn.execute(
        f"""INSERT INTO data_requests (user_id, kind, reason) VALUES (%s, 'erasure', %s)
            ON CONFLICT DO NOTHING RETURNING {DATA_REQUEST_COLUMNS}""",
        (user.id, (body.reason or "").strip() or None)).fetchone()
    if row is None:
        raise ApiError(409, "data_request_exists")
    audit(conn, user.id, "data.erasure_requested", "data_request", str(row["id"]))
    return row


@router.get("/me/data-requests", response_model=list[DataRequest])
def my_data_requests(user: CurrentUser = Depends(require("my_data.request")),
                     conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return conn.execute(f"""SELECT {DATA_REQUEST_COLUMNS} FROM data_requests WHERE user_id = %s
                            ORDER BY requested_at DESC LIMIT 50""", (user.id,)).fetchall()


# --- disputes ------------------------------------------------------------------------------------

DisputeKind = Literal["booking_amount", "refund", "listing_mismatch", "conduct", "other"]
# upi_payment: reported on a Pay by UPI payment (POST /v1/upi-payments/report-problem), not chosen here.
DisputeKindOut = Literal["booking_amount", "refund", "listing_mismatch", "conduct", "other", "upi_payment"]


class DisputeIn(BaseModel):
    kind: DisputeKind
    description: str = Field(min_length=20, max_length=1000)


class Dispute(BaseModel):
    id: UUID
    booking_id: UUID | None = Field(description="Null for a problem with a rent or deposit payment")
    property: str
    kind: DisputeKindOut
    payment_ref: str | None = Field(None, description="PY- reference of the Pay by UPI payment it is about")
    upi_ref: str | None = Field(None, description="The payer's 12-digit UPI reference, if given")
    description: str
    status: Literal["open", "resolved"]
    resolution: str | None = Field(description="Support's answer (shown to the tenant)")
    created_at: datetime
    resolved_at: datetime | None


DISPUTE_FROM = """FROM disputes d LEFT JOIN bookings b ON b.id = d.booking_id
                  LEFT JOIN payment_orders o ON o.id = d.payment_order_id
                  JOIN properties p ON p.id = coalesce(o.property_id, b.property_id)"""
DISPUTE_SELECT = """SELECT d.id, d.booking_id, p.name AS property, d.kind, d.description, d.status, d.resolution,
                           d.created_at, d.resolved_at, o.ref AS payment_ref, d.upi_ref """ + DISPUTE_FROM


@router.post("/bookings/{booking_id}/disputes", status_code=201, response_model=Dispute)
def report_problem(booking_id: UUID, body: DisputeIn, user: CurrentUser = Depends(require("disputes.report")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Report a problem with one of your bookings (booking amount, refund, the PG not matching its
    listing, conduct). One open report per booking."""
    if not conn.execute("SELECT 1 FROM bookings WHERE id = %s AND tenant_user_id = %s",
                        (booking_id, user.id)).fetchone():
        raise ApiError(404, "request_not_found")
    row = conn.execute(
        """INSERT INTO disputes (booking_id, raised_by, kind, description) VALUES (%s, %s, %s, %s)
           ON CONFLICT DO NOTHING RETURNING id""",
        (booking_id, user.id, body.kind, body.description.strip())).fetchone()
    if row is None:
        raise ApiError(409, "dispute_exists")
    audit(conn, user.id, "dispute.open", "dispute", str(row["id"]), {"kind": body.kind})
    return conn.execute(DISPUTE_SELECT + " WHERE d.id = %s", (row["id"],)).fetchone()


@router.get("/me/disputes", response_model=list[Dispute])
def my_disputes(user: CurrentUser = Depends(require("disputes.report")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return conn.execute(DISPUTE_SELECT + " WHERE d.raised_by = %s ORDER BY d.created_at DESC LIMIT 50",
                        (user.id,)).fetchall()
