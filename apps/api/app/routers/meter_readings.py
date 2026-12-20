"""Monthly meter readings: the owner or warden records each resident's reading; the electricity it charges is part of
Pending rent (docs/adr/0038). Staff never see these (they hold no meter_readings permission)."""
from datetime import date, datetime
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app import electricity, rent
from app.auth import CurrentUser, audit, load_property, load_stay, require
from app.db import get_conn
from app.electricity import PendingParts
from app.errors import ApiError

router = APIRouter(tags=["money"])

MONTH_PATTERN = r"^\d{4}-(0[1-9]|1[0-2])$"


class MeterReading(BaseModel):
    id: int
    month: date = Field(description="First day of the month the reading is for")
    reading: int
    previous_reading: int | None = Field(description="Null for the stay's first (starting) reading")
    units: int | None = Field(description="reading - previous_reading; null for the starting reading")
    unit_paise: int | None = Field(description="Rate per unit charged; null for the starting reading")
    amount_paise: int = Field(description="units x unit_paise, in Pending rent; 0 for the starting reading")
    correction_reason: str | None = Field(description="Set when this reading corrects an earlier one")
    created_at: datetime


class StayMeter(BaseModel):
    stay_id: UUID
    metered: bool = Field(description="The property charges electricity by meter, with a rate per unit")
    unit_paise: int | None = Field(description="The property's rate per unit now")
    this_month: date = Field(description="First day of this month (IST): the month a new reading is for")
    can_record: bool = Field(description="Metered, the stay is current and this month has no reading yet")
    readings: list[MeterReading] = Field(description="Readings as they stand (corrections applied), latest first, "
                                                     "at most 12")
    pending: PendingParts


class ReadingIn(BaseModel):
    month: str = Field(pattern=MONTH_PATTERN, description="YYYY-MM")
    reading: int = Field(ge=0, le=99_999_999, description="The meter's number (whole units)")
    correction_reason: str | None = Field(
        default=None, min_length=5, max_length=200,
        description="Correct this month's reading (only the latest one can be): why. Its charge goes back and the "
                    "new amount is charged.")


def _reading_out(row: dict) -> dict:
    return {**{k: row[k] for k in ("id", "month", "reading", "previous_reading", "units", "unit_paise",
                                     "amount_paise", "created_at")},
            "correction_reason": row["reason"] if row["corrects_id"] else None}


def _terms(conn: psycopg.Connection, property_id: UUID) -> tuple[bool, int | None]:
    p = conn.execute("SELECT electricity, electricity_unit_paise FROM properties WHERE id = %s",
                     (property_id,)).fetchone()
    metered = p["electricity"] == "metered" and p["electricity_unit_paise"] is not None
    return metered, p["electricity_unit_paise"] if metered else None


def _audit(conn: psycopg.Connection, user: CurrentUser, stay_id: UUID, row: dict) -> None:
    audit(conn, user.id, "meter_reading.correct" if row["corrects_id"] else "meter_reading.record", "stay",
          str(stay_id), {"month": row["month"].isoformat(), "reading": row["reading"], "units": row["units"],
                         "amount_paise": row["amount_paise"]})


@router.get("/stays/{stay_id}/meter-readings", response_model=StayMeter)
def stay_meter_readings(stay_id: UUID, user: CurrentUser = Depends(require("meter_readings.read")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A resident's meter readings, the rate, and the electricity in their Pending rent."""
    stay = load_stay(conn, user, stay_id)
    metered, unit = _terms(conn, stay["property_id"])
    this_month = rent.today(conn).replace(day=1)
    rows = conn.execute("SELECT * FROM meter_readings_effective WHERE stay_id = %s ORDER BY month DESC LIMIT 12",
                        (stay_id,)).fetchall()
    return {"stay_id": stay_id, "metered": metered, "unit_paise": unit, "this_month": this_month,
            "can_record": metered and stay["move_out_date"] is None and not (rows and rows[0]["month"] >= this_month),
            "readings": [_reading_out(r) for r in rows], "pending": electricity.pending_parts(conn, stay_id)}


@router.post("/stays/{stay_id}/meter-readings", status_code=201, response_model=MeterReading)
def record_meter_reading(stay_id: UUID, body: ReadingIn, user: CurrentUser = Depends(require("meter_readings.write")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Record this month's reading (the first one of a stay is its starting reading: nothing is charged), or correct
    the latest one with a reason. Units x the rate per unit is added to Pending rent. Audited."""
    load_stay(conn, user, stay_id)
    row = electricity.record(conn, stay_id, electricity.month_start(body.month), body.reading, user.id,
                             body.correction_reason)
    _audit(conn, user, stay_id, row)
    return _reading_out(row)


class LastReading(BaseModel):
    month: date
    reading: int
    created_at: datetime


class PropertyMeterRow(BaseModel):
    stay_id: UUID
    room: str
    bed: str
    first_name: str
    last: LastReading | None = Field(description="The latest reading before the month asked for")
    this_month: MeterReading | None = Field(description="The reading for the month asked for, when recorded")


class PropertyMeterReadings(BaseModel):
    month: date
    metered: bool
    unit_paise: int | None
    rows: list[PropertyMeterRow] = Field(description="Current residents by room and bed (a property's beds: no "
                                                     "paging needed)")


@router.get("/properties/{property_id}/meter-readings", response_model=PropertyMeterReadings)
def property_meter_readings(property_id: UUID, month: str | None = Query(default=None, pattern=MONTH_PATTERN,
                                                                    description="YYYY-MM; this month by default"),
                            user: CurrentUser = Depends(require("meter_readings.read")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Every current resident of a property with their last reading and this month's (to enter many at once)."""
    load_property(conn, user, property_id)
    metered, unit = _terms(conn, property_id)
    m = electricity.month_start(month) if month else rent.today(conn).replace(day=1)
    stays = conn.execute(
        """SELECT s.id AS stay_id, r.label AS room, b.label AS bed, split_part(res.full_name, ' ', 1) AS first_name
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id
           WHERE r.property_id = %s AND s.move_out_date IS NULL ORDER BY r.label, b.label""",
        (property_id,)).fetchall() if metered else []
    ids = [s["stay_id"] for s in stays]
    last = {r["stay_id"]: r for r in conn.execute(
        """SELECT DISTINCT ON (stay_id) stay_id, month, reading, created_at FROM meter_readings_effective
           WHERE stay_id = ANY(%s) AND month < %s ORDER BY stay_id, month DESC""", (ids, m)).fetchall()}
    now = {r["stay_id"]: r for r in conn.execute(
        "SELECT * FROM meter_readings_effective WHERE stay_id = ANY(%s) AND month = %s", (ids, m)).fetchall()}
    return {"month": m, "metered": metered, "unit_paise": unit,
            "rows": [{**s, "last": last.get(s["stay_id"]),
                      "this_month": _reading_out(now[s["stay_id"]]) if s["stay_id"] in now else None}
                     for s in stays]}


class ManyReadingIn(BaseModel):
    stay_id: UUID
    reading: int = Field(ge=0, le=99_999_999)


class ManyReadingsIn(BaseModel):
    month: str = Field(pattern=MONTH_PATTERN, description="YYYY-MM")
    readings: list[ManyReadingIn] = Field(min_length=1, max_length=500)


class SavedReading(MeterReading):
    stay_id: UUID


class NotSaved(BaseModel):
    stay_id: UUID
    code: str = Field(description="Error code, as a single save would answer (e.g. meter_reading_decreased)")


class ManyReadingsResult(BaseModel):
    saved: list[SavedReading]
    not_saved: list[NotSaved]


@router.post("/properties/{property_id}/meter-readings", response_model=ManyReadingsResult)
def record_meter_readings(property_id: UUID, body: ManyReadingsIn,
                          user: CurrentUser = Depends(require("meter_readings.write")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Several residents' readings for one month at once. Each row is saved or refused on its own (refused rows come
    back with their error code). Each saved reading is audited."""
    load_property(conn, user, property_id)
    m = electricity.month_start(body.month)
    here = {r["id"] for r in conn.execute(
        """SELECT s.id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           WHERE r.property_id = %s AND s.id = ANY(%s)""", (property_id, [x.stay_id for x in body.readings]))}
    saved, not_saved = [], []
    for x in body.readings:
        if x.stay_id not in here:  # another property's (or operator's) stay: the same answer as a missing one
            not_saved.append({"stay_id": x.stay_id, "code": "stay_not_found"})
            continue
        try:
            row = electricity.record(conn, x.stay_id, m, x.reading, user.id)
        except ApiError as e:
            not_saved.append({"stay_id": x.stay_id, "code": e.code})
            continue
        _audit(conn, user, x.stay_id, row)
        saved.append({**_reading_out(row), "stay_id": x.stay_id})
    return {"saved": saved, "not_saved": not_saved}
