"""Monthly meter readings and electricity in Pending rent (docs/adr/0038, migration 090).

The database does the work: a reading's triggers find the meter's previous reading, work out units and amount (integer
paise), split a room meter's amount among the room's residents by days present, and post each share as an
`electricity_due` ledger row, which `stay_balances` counts in Pending rent. This module records readings (mapping the
database's refusals to error codes), says when a reading is unusually high (a warning, never a refusal) and reads the
electricity part of Pending rent (`pending_electricity`) so screens can show it next to rent.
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

UNUSUAL_TIMES = 3     # warn when a period's units are more than 3x the meter's usual
USUAL_PERIODS = 3     # usual = the average units of the meter's last 3 periods


class ElectricityLine(BaseModel):
    """One electricity charge still (partly) unpaid: the meter's units x rate and, for a room meter, this resident's
    share by days present."""
    month: date = Field(description="First day of the reading's month")
    shared: bool = Field(description="A room meter shared by the room's residents (else the resident's own meter)")
    previous_read_on: date
    read_on: date
    previous_reading: int
    reading: int
    units: int = Field(description="The meter's units in the period")
    unit_paise: int
    meter_paise: int = Field(description="units x unit_paise: the meter's whole amount")
    days: int = Field(description="Days this resident was present in the period")
    all_days: int = Field(description="Days of every resident sharing the meter, added up")
    charged_paise: int = Field(description="This resident's share: meter_paise x days / all_days (whole paise)")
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
        """SELECT month, shared, previous_read_on, read_on, previous_reading, reading, units, unit_paise, meter_paise,
                  days, all_days, charged_paise, unpaid_paise
           FROM pending_electricity WHERE stay_id = %s ORDER BY month, ledger_entry_id""", (stay_id,)).fetchall()
    electricity = sum(x["unpaid_paise"] for x in lines)
    return {"pending_paise": pending, "rent_paise": max(0, pending - electricity), "electricity": lines}


def meter_key(room_id: UUID | None, stay_id: UUID | None) -> str:
    return f"room:{room_id}" if room_id else f"stay:{stay_id}"


def usual_units(conn: psycopg.Connection, meter: str, before: date) -> int | None:
    """The meter's usual units: the average of its last 3 periods before `before` (a month); None without history."""
    row = conn.execute(
        """SELECT round(avg(units))::bigint AS usual, count(*) AS n FROM (
               SELECT units FROM meter_readings_effective
               WHERE meter = %s AND month < %s AND units IS NOT NULL ORDER BY month DESC LIMIT %s) x""",
        (meter, before, USUAL_PERIODS)).fetchone()
    return int(row["usual"]) if row["n"] else None


def is_unusual(units: int | None, usual: int | None) -> bool:
    return units is not None and usual is not None and units > UNUSUAL_TIMES * usual


def record(conn: psycopg.Connection, *, room_id: UUID | None = None, stay_id: UUID | None = None,
           read_on: date | None, reading: int, actor_id: UUID, correction_reason: str | None = None) -> dict:
    """Record a meter's reading (a room's, or a resident's own), or correct that month's reading with a reason. The
    reading date is today (IST, the app's clock) unless given; never later. Returns the new reading row."""
    today = rent.today(conn)
    read_on = read_on or today
    if read_on > today:
        raise ApiError(422, "meter_reading_month_invalid")
    meter = meter_key(room_id, stay_id)
    corrects = None
    if correction_reason is not None:
        old = conn.execute("SELECT id FROM meter_readings_effective WHERE meter = %s AND month = %s",
                           (meter, read_on.replace(day=1))).fetchone()
        if old is None:
            raise ApiError(404, "not_found", "No reading for this month to correct")
        corrects = old["id"]
    try:
        with conn.transaction():
            return conn.execute(
                """INSERT INTO meter_readings (room_id, stay_id, read_on, reading, corrects_id, reason, created_by)
                   VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING *""",
                (room_id, stay_id, read_on, reading, corrects,
                 correction_reason.strip() if correction_reason else None, actor_id)).fetchone()
    except (psycopg.errors.CheckViolation, psycopg.errors.UniqueViolation) as e:
        refusal = _REFUSALS.get(e.diag.constraint_name or "")
        if refusal is None:
            raise
        raise ApiError(*refusal) from None


def shares(conn: psycopg.Connection, reading_ids: list[int]) -> dict[int, list[dict]]:
    """Who was charged what for each reading (bed and first name: owners and wardens only)."""
    out: dict[int, list[dict]] = {i: [] for i in reading_ids}
    for r in conn.execute(
            """SELECT mc.reading_id, mc.stay_id, b.label AS bed, split_part(res.full_name, ' ', 1) AS first_name,
                      mc.days, mc.amount_paise
               FROM meter_charges mc JOIN stays s ON s.id = mc.stay_id JOIN beds b ON b.id = s.bed_id
               JOIN residents res ON res.id = s.resident_id
               WHERE mc.reading_id = ANY(%s) ORDER BY b.label, mc.stay_id""", (reading_ids,)).fetchall():
        out[r.pop("reading_id")].append(r)
    return out
