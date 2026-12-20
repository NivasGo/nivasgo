"""Monthly meter readings and electricity in Pending rent (docs/adr/0038, migration 090).

The database does the work: a reading row's trigger finds the previous reading, works out units and amount (integer
paise) and posts the `electricity_due` ledger row, which `stay_balances` counts in Pending rent. This module records
readings (mapping the database's refusals to error codes) and reads the electricity part of Pending rent
(`pending_electricity`) so screens can show "N units x ₹X" next to rent.
"""
from __future__ import annotations

from datetime import date
from uuid import UUID

import psycopg
from pydantic import BaseModel, Field

from app import rent
from app.errors import ApiError

# The database's refusals (constraint names in migration 090) -> (status, error code).
_REFUSALS = {
    "meter_reading_stay_open": (409, "stay_closed"),
    "meter_reading_needs_metered": (409, "electricity_not_metered"),
    "meter_reading_after_move_in": (422, "meter_reading_month_invalid"),
    "meter_reading_month_order": (409, "meter_reading_exists"),
    "one_meter_reading_per_month": (409, "meter_reading_exists"),
    "meter_reading_corrects_latest": (409, "meter_reading_not_latest"),
    "meter_reading_decreased": (422, "meter_reading_decreased"),
}


class ElectricityLine(BaseModel):
    """One month's electricity charge still (partly) unpaid: units x rate."""
    month: date = Field(description="First day of the reading's month")
    previous_reading: int
    reading: int
    units: int
    unit_paise: int
    charged_paise: int = Field(description="units x unit_paise")
    unpaid_paise: int = Field(description="The part still in Pending rent (payments settle the oldest charges first)")


class PendingParts(BaseModel):
    """Pending rent split into rent and electricity; the parts add up to pending_paise."""
    pending_paise: int
    rent_paise: int
    electricity: list[ElectricityLine]


def month_start(value: str) -> date:
    """'YYYY-MM' -> the first of that month."""
    year, month = value.split("-")
    return date(int(year), int(month), 1)


def pending_parts(conn: psycopg.Connection, stay_id: UUID) -> dict:
    pending = max(0, int(conn.execute("SELECT rent_outstanding_paise FROM stay_balances WHERE stay_id = %s",
                                      (stay_id,)).fetchone()["rent_outstanding_paise"]))
    lines = conn.execute(
        """SELECT month, previous_reading, reading, units, unit_paise, charged_paise, unpaid_paise
           FROM pending_electricity WHERE stay_id = %s ORDER BY month""", (stay_id,)).fetchall()
    electricity = sum(x["unpaid_paise"] for x in lines)
    return {"pending_paise": pending, "rent_paise": max(0, pending - electricity), "electricity": lines}


def record(conn: psycopg.Connection, stay_id: UUID, month: date, reading: int, actor_id: UUID,
           correction_reason: str | None = None) -> dict:
    """Record a stay's reading for a month (or correct that month's reading, with a reason). The month runs from the
    stay's move-in month to this month (IST, the app's clock). Returns the new reading row."""
    if month > rent.today(conn).replace(day=1):
        raise ApiError(422, "meter_reading_month_invalid")
    corrects = None
    if correction_reason is not None:
        old = conn.execute("SELECT id FROM meter_readings_effective WHERE stay_id = %s AND month = %s",
                           (stay_id, month)).fetchone()
        if old is None:
            raise ApiError(404, "not_found", "No reading for this month to correct")
        corrects = old["id"]
    try:
        with conn.transaction():
            return conn.execute(
                """INSERT INTO meter_readings (stay_id, month, reading, corrects_id, reason, created_by)
                   VALUES (%s, %s, %s, %s, %s, %s) RETURNING *""",
                (stay_id, month, reading, corrects, correction_reason.strip() if correction_reason else None,
                 actor_id)).fetchone()
    except (psycopg.errors.CheckViolation, psycopg.errors.UniqueViolation) as e:
        refusal = _REFUSALS.get(e.diag.constraint_name or "")
        if refusal is None:
            raise
        raise ApiError(*refusal) from None
