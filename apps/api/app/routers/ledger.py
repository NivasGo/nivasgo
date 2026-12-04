import calendar
import re
from datetime import date, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app.auth import CurrentUser, active_operator, audit, load_stay, require
from app.db import get_conn
from app.errors import ApiError
from app.idempotency import IdempotencyKey, Idempotent
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params

router = APIRouter(tags=["money"])


class PaymentIn(BaseModel):
    stay_id: UUID
    amount_paise: int = Field(gt=0)
    method: Literal["upi", "cash", "bank", "card"] = "upi"
    external_ref: str | None = Field(default=None, description="UPI txn id; makes the call idempotent")


class ReverseIn(BaseModel):
    reason: str = Field(min_length=5)


class BillingRunIn(BaseModel):
    period: str = Field(pattern=r"^\d{4}-(0[1-9]|1[0-2])$", description="YYYY-MM")


LedgerEntryType = Literal["rent_due", "payment", "deposit_received", "deposit_deduction", "deposit_refund",
                          "adjustment", "reversal"]


class LedgerEntry(BaseModel):
    id: int
    stay_id: UUID
    entry_type: LedgerEntryType
    amount_paise: int
    period: date | None
    method: Literal["upi", "cash", "bank", "card"] | None
    external_ref: str | None
    reason: str | None
    reverses_entry_id: int | None
    created_at: datetime


class PaymentResult(LedgerEntry):
    duplicate: bool = Field(description="True when external_ref matched an earlier identical payment")


class BillingRunResult(BaseModel):
    period: str
    open_stays: int
    charges_created: int


class PendingRentRow(BaseModel):
    """Owner/warden only. Contains resident name and phone; never exposed publicly."""

    stay_id: UUID
    property: str
    room: str
    bed: str
    resident: str
    phone: str
    rent_outstanding_paise: int


class PendingRentPage(Page[PendingRentRow]):
    total_paise: int = Field(description="Pending rent of every row on every page (show this, never a client-side sum)")


def ledger_entry(row: dict) -> dict:
    """Ledger rows minus internal columns (evidence_url, created_by)."""
    return {k: row[k] for k in LedgerEntry.model_fields if k in row} | {"entry_type": str(row["entry_type"])}


def prorated_rent(rent_paise: int, move_in_date: date, period_start: date) -> int:
    """Full rent for whole months; first month prorated by days stayed, rounded to the rupee."""
    days_in_month = calendar.monthrange(period_start.year, period_start.month)[1]
    if move_in_date <= period_start:
        return rent_paise
    days = days_in_month - move_in_date.day + 1
    return round(rent_paise * days / days_in_month / 100) * 100


@router.post("/ledger/payments", status_code=201, response_model=PaymentResult)
def record_payment(body: PaymentIn, idempotency_key: IdempotencyKey = None,
                   user: CurrentUser = Depends(require("ledger.write")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Rent received directly (cash, UPI to the owner...). Send an Idempotency-Key when the call may be
    repeated (the phone's offline queue): a repeat returns the first entry and records nothing."""
    load_stay(conn, user, body.stay_id)
    idem = Idempotent(conn, user, idempotency_key, "record_payment", body)
    if (done := idem.replay()) is not None:
        return done
    if body.external_ref:
        existing = conn.execute("SELECT * FROM ledger_entries WHERE external_ref = %s",
                                (body.external_ref,)).fetchone()
        if existing:
            if existing["stay_id"] != body.stay_id or existing["amount_paise"] != body.amount_paise:
                raise ApiError(409, "payment_ref_conflict")
            return idem.save({**ledger_entry(existing), "duplicate": True})
    row = conn.execute(
        """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, external_ref, created_by)
           VALUES (%s, 'payment', %s, %s, %s, %s) RETURNING *""",
        (body.stay_id, body.amount_paise, body.method, body.external_ref, user.id),
    ).fetchone()
    return idem.save({**ledger_entry(row), "duplicate": False})


@router.post("/ledger/{entry_id}/reverse", status_code=201, response_model=LedgerEntry)
def reverse_entry(entry_id: int, body: ReverseIn, user: CurrentUser = Depends(require("ledger.reverse")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    original = conn.execute("SELECT * FROM ledger_entries WHERE id = %s", (entry_id,)).fetchone()
    if not original:
        raise ApiError(404, "ledger_entry_not_found")
    load_stay(conn, user, original["stay_id"])
    if original["entry_type"] == "reversal":
        raise ApiError(422, "reversal_of_reversal")
    row = conn.execute(
        """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, reason, reverses_entry_id, created_by)
           VALUES (%s, 'reversal', %s, %s, %s, %s) RETURNING *""",
        (original["stay_id"], original["amount_paise"], body.reason, entry_id, user.id),
    ).fetchone()
    audit(conn, user.id, "ledger.reverse", "ledger_entry", str(entry_id), {"reason": body.reason})
    return ledger_entry(row)


@router.post("/billing/run", response_model=BillingRunResult)
def run_billing(body: BillingRunIn, user: CurrentUser = Depends(require("billing.run")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Raises one rent charge per open stay for the month. Safe to run repeatedly."""
    year, month = map(int, re.split("-", body.period))
    start = date(year, month, 1)
    end = date(year, month, calendar.monthrange(year, month)[1])
    stays = conn.execute(
        """SELECT s.id, s.rent_paise, s.move_in_date
           FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id
           WHERE p.operator_id = %s AND s.move_out_date IS NULL AND s.move_in_date <= %s""",
        (active_operator(user), end),
    ).fetchall()
    created = 0
    for s in stays:
        cur = conn.execute(
            """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, period, created_by)
               VALUES (%s, 'rent_due', %s, %s, %s)
               ON CONFLICT (stay_id, period) WHERE entry_type = 'rent_due' DO NOTHING""",
            (s["id"], prorated_rent(s["rent_paise"], s["move_in_date"], start), start, user.id),
        )
        created += cur.rowcount
    return {"period": body.period, "open_stays": len(stays), "charges_created": created}


@router.get("/pending-rent", response_model=PendingRentPage)
def pending_rent(page: PageParams = Depends(page_params), property_id: UUID | None = None,
                 user: CurrentUser = Depends(require("ledger.read")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Open stays with rent outstanding, highest first, for the operator or one of its properties.
    Cursor-paginated; `total_paise` covers every page."""
    after = decode_cursor(page.cursor, scope="pending_rent")
    rows = conn.execute(
        """SELECT s.id AS stay_id, p.name AS property, r.label AS room, b.label AS bed,
                  res.full_name AS resident, res.phone, sb.rent_outstanding_paise
           FROM stay_balances sb JOIN stays s ON s.id = sb.stay_id
           JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id JOIN residents res ON res.id = s.resident_id
           WHERE p.operator_id = %(op)s AND s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0
             AND (%(prop)s::uuid IS NULL OR p.id = %(prop)s)
             AND (%(a_amt)s::bigint IS NULL OR (sb.rent_outstanding_paise, s.id) < (%(a_amt)s, %(a_id)s::uuid))
           ORDER BY sb.rent_outstanding_paise DESC, s.id DESC
           LIMIT %(n)s""",
        {"op": active_operator(user), "prop": property_id, "a_amt": after[0] if after else None,
         "a_id": after[1] if after else None, "n": page.limit + 1},
    ).fetchall()
    total = conn.execute(
        """SELECT coalesce(sum(sb.rent_outstanding_paise), 0)::bigint AS total FROM stay_balances sb
           JOIN stays s ON s.id = sb.stay_id JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id
           WHERE p.operator_id = %s AND s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0
             AND (%s::uuid IS NULL OR p.id = %s)""",
        (active_operator(user), property_id, property_id)).fetchone()["total"]
    return make_page(rows, page.limit, scope="pending_rent",
                     key=lambda r: [r["rent_outstanding_paise"], str(r["stay_id"])]) | {"total_paise": int(total)}
