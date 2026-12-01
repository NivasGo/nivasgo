import calendar
import re
from datetime import date
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import OPS, CurrentUser, audit, load_stay, require
from app.db import get_conn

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


def prorated_rent(rent_paise: int, move_in_date: date, period_start: date) -> int:
    """Full rent for whole months; first month prorated by days stayed, rounded to the rupee."""
    days_in_month = calendar.monthrange(period_start.year, period_start.month)[1]
    if move_in_date <= period_start:
        return rent_paise
    days = days_in_month - move_in_date.day + 1
    return round(rent_paise * days / days_in_month / 100) * 100


@router.post("/ledger/payments", status_code=201)
def record_payment(body: PaymentIn, user: CurrentUser = Depends(require(*OPS)),
                   conn: psycopg.Connection = Depends(get_conn)):
    load_stay(conn, user, body.stay_id)
    if body.external_ref:
        existing = conn.execute("SELECT * FROM ledger_entries WHERE external_ref = %s",
                                (body.external_ref,)).fetchone()
        if existing:
            if existing["stay_id"] != body.stay_id or existing["amount_paise"] != body.amount_paise:
                raise HTTPException(409, "external_ref already used for a different payment")
            return {**existing, "duplicate": True}
    row = conn.execute(
        """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, method, external_ref, created_by)
           VALUES (%s, 'payment', %s, %s, %s, %s) RETURNING *""",
        (body.stay_id, body.amount_paise, body.method, body.external_ref, user.id),
    ).fetchone()
    return {**row, "duplicate": False}


@router.post("/ledger/{entry_id}/reverse", status_code=201)
def reverse_entry(entry_id: int, body: ReverseIn, user: CurrentUser = Depends(require("owner")),
                  conn: psycopg.Connection = Depends(get_conn)):
    original = conn.execute("SELECT * FROM ledger_entries WHERE id = %s", (entry_id,)).fetchone()
    if not original:
        raise HTTPException(404, "Entry not found")
    load_stay(conn, user, original["stay_id"])
    if original["entry_type"] == "reversal":
        raise HTTPException(422, "Cannot reverse a reversal; post a new entry instead")
    row = conn.execute(
        """INSERT INTO ledger_entries (stay_id, entry_type, amount_paise, reason, reverses_entry_id, created_by)
           VALUES (%s, 'reversal', %s, %s, %s, %s) RETURNING *""",
        (original["stay_id"], original["amount_paise"], body.reason, entry_id, user.id),
    ).fetchone()
    audit(conn, user.id, "ledger.reverse", "ledger_entry", str(entry_id), {"reason": body.reason})
    return row


@router.post("/billing/run")
def run_billing(body: BillingRunIn, user: CurrentUser = Depends(require("owner")),
                conn: psycopg.Connection = Depends(get_conn)):
    """Raises one rent charge per open stay for the month. Safe to run repeatedly."""
    year, month = map(int, re.split("-", body.period))
    start = date(year, month, 1)
    end = date(year, month, calendar.monthrange(year, month)[1])
    stays = conn.execute(
        """SELECT s.id, s.rent_paise, s.move_in_date
           FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id
           WHERE p.operator_id = %s AND s.move_out_date IS NULL AND s.move_in_date <= %s""",
        (user.operator_id, end),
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


@router.get("/pending-rent")
def pending_rent(user: CurrentUser = Depends(require(*OPS)), conn: psycopg.Connection = Depends(get_conn)):
    return conn.execute(
        """SELECT p.name AS property, r.label AS room, b.label AS bed, res.full_name AS resident,
                  res.phone, sb.rent_outstanding_paise, s.id AS stay_id
           FROM stay_balances sb JOIN stays s ON s.id = sb.stay_id
           JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN properties p ON p.id = r.property_id JOIN residents res ON res.id = s.resident_id
           WHERE p.operator_id = %s AND s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0
           ORDER BY sb.rent_outstanding_paise DESC""",
        (user.operator_id,),
    ).fetchall()
