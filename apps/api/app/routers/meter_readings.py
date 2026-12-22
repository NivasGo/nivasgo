"""Monthly meter readings: the owner or warden reads each room's meter (or a resident's own meter); the electricity it
charges, split among the room's residents by days present, is part of Pending rent (docs/adr/0038). Staff never see
these (they hold no meter_readings permission)."""
from datetime import date, datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field, model_validator

from app import electricity, rent
from app.auth import CurrentUser, audit, load_property, load_stay, require
from app.db import get_conn
from app.electricity import PendingParts
from app.errors import ApiError

router = APIRouter(tags=["money"])

MONTH_PATTERN = r"^\d{4}-(0[1-9]|1[0-2])$"
MeterKind = Literal["room", "own"]


class Share(BaseModel):
    """One resident's part of a reading (owners and wardens only)."""
    stay_id: UUID
    bed: str
    first_name: str
    days: int = Field(description="Days present in the period")
    amount_paise: int


class MeterReading(BaseModel):
    id: int
    kind: MeterKind = Field(description="room: the room's meter, split by days present; own: one resident's meter")
    room_id: UUID | None
    stay_id: UUID | None
    month: date = Field(description="First day of the month the reading is for")
    read_on: date
    reading: int
    previous_reading: int | None = Field(description="Null for the meter's first (starting) reading")
    previous_read_on: date | None
    units: int | None = Field(description="reading - previous_reading; null for the starting reading")
    unit_paise: int | None = Field(description="Rate per unit charged; null for the starting reading")
    amount_paise: int = Field(description="units x unit_paise, split among the residents; 0 for the starting reading")
    correction_reason: str | None = Field(description="Set when this reading corrects an earlier one")
    usual_units: int | None = Field(description="The meter's usual units (average of its 3 periods before); null "
                                                "without history")
    unusual: bool = Field(description="units more than 3x usual_units: a warning to check the reading, not a refusal")
    shares: list[Share] = Field(description="Who was charged what (empty for a starting reading)")
    created_at: datetime


class MeterState(BaseModel):
    kind: MeterKind
    room_id: UUID
    room: str
    stay_id: UUID | None = Field(description="The resident of an own meter")
    can_record: bool = Field(description="Metered, the stay is current and this month has no reading yet")
    usual_units: int | None = Field(description="Usual units for a new reading this month; warn above 3x")
    readings: list[MeterReading] = Field(description="Readings as they stand, latest first, at most 12")


class StayMeter(BaseModel):
    stay_id: UUID
    metered: bool = Field(description="The property charges electricity by meter, with a rate per unit")
    unit_paise: int | None = Field(description="The property's rate per unit now")
    this_month: date = Field(description="First day of this month (IST)")
    today: date = Field(description="Today (IST): a new reading's date unless another is given")
    own_meter: bool = Field(description="This resident has their own meter (else the room's meter, shared)")
    meter: MeterState = Field(description="The meter that charges this resident now")
    pending: PendingParts


class ReadingIn(BaseModel):
    reading: int = Field(ge=0, le=99_999_999, description="The meter's number (whole units)")
    read_on: date | None = Field(default=None, description="The day the meter was read; today (IST) by default")
    correction_reason: str | None = Field(
        default=None, min_length=5, max_length=200,
        description="Correct this month's reading (only the latest one can be): why. Its charges go back and the "
                    "new amount is split and charged.")


def _terms(conn: psycopg.Connection, property_id: UUID) -> tuple[bool, int | None]:
    p = conn.execute("SELECT electricity, electricity_unit_paise FROM properties WHERE id = %s",
                     (property_id,)).fetchone()
    metered = p["electricity"] == "metered" and p["electricity_unit_paise"] is not None
    return metered, p["electricity_unit_paise"] if metered else None


def _readings_out(conn: psycopg.Connection, rows: list[dict]) -> list[dict]:
    split = electricity.shares(conn, [r["id"] for r in rows])
    out = []
    for r in rows:
        usual = electricity.usual_units(conn, r["meter"], r["month"])
        out.append({**{k: r[k] for k in ("id", "room_id", "stay_id", "month", "read_on", "reading",
                                         "previous_reading", "previous_read_on", "units", "unit_paise",
                                         "amount_paise", "created_at")},
                    "kind": "room" if r["room_id"] else "own",
                    "correction_reason": r["reason"] if r["corrects_id"] else None,
                    "usual_units": usual, "unusual": electricity.is_unusual(r["units"], usual),
                    "shares": split[r["id"]]})
    return out


def _audit(conn: psycopg.Connection, user: CurrentUser, row: dict) -> None:
    entity, entity_id = ("room", row["room_id"]) if row["room_id"] else ("stay", row["stay_id"])
    audit(conn, user.id, "meter_reading.correct" if row["corrects_id"] else "meter_reading.record", entity,
          str(entity_id), {"month": row["month"].isoformat(), "read_on": row["read_on"].isoformat(),
                           "reading": row["reading"], "units": row["units"], "amount_paise": row["amount_paise"]})


def _load_room(conn: psycopg.Connection, user: CurrentUser, room_id: UUID) -> dict:
    row = conn.execute("SELECT r.*, p.operator_id FROM rooms r JOIN properties p ON p.id = r.property_id "
                       "WHERE r.id = %s", (room_id,)).fetchone()
    if not row or row["operator_id"] not in user.operator_ids:
        raise ApiError(404, "room_not_found")
    return row


def _own_meter(conn: psycopg.Connection, stay_id: UUID) -> bool:
    return conn.execute("SELECT 1 FROM own_meter_start WHERE stay_id = %s", (stay_id,)).fetchone() is not None


@router.get("/stays/{stay_id}/meter-readings", response_model=StayMeter)
def stay_meter_readings(stay_id: UUID, user: CurrentUser = Depends(require("meter_readings.read")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The meter that charges a resident (their room's, or their own), its readings, the rate, and the electricity in
    their Pending rent."""
    stay = load_stay(conn, user, stay_id)
    metered, unit = _terms(conn, stay["property_id"])
    today = rent.today(conn)
    this_month = today.replace(day=1)
    room = conn.execute("SELECT r.id, r.label FROM beds b JOIN rooms r ON r.id = b.room_id WHERE b.id = %s",
                        (stay["bed_id"],)).fetchone()
    own = _own_meter(conn, stay_id)
    key = electricity.meter_key(None if own else room["id"], stay_id if own else None)
    rows = conn.execute("SELECT * FROM meter_readings_effective WHERE meter = %s ORDER BY month DESC LIMIT 12",
                        (key,)).fetchall()
    open_ok = stay["move_out_date"] is None
    return {"stay_id": stay_id, "metered": metered, "unit_paise": unit, "this_month": this_month, "today": today,
            "own_meter": own,
            "meter": {"kind": "own" if own else "room", "room_id": room["id"], "room": room["label"],
                      "stay_id": stay_id if own else None,
                      "can_record": metered and open_ok and not (rows and rows[0]["month"] >= this_month),
                      "usual_units": electricity.usual_units(conn, key, this_month),
                      "readings": _readings_out(conn, rows)},
            "pending": electricity.pending_parts(conn, stay_id)}


@router.post("/stays/{stay_id}/meter-readings", status_code=201, response_model=MeterReading)
def record_own_meter_reading(stay_id: UUID, body: ReadingIn,
                             user: CurrentUser = Depends(require("meter_readings.write")),
                             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A resident's own meter. The first reading starts it (nothing charged) and takes the resident out of the room's
    split from that day; each later one charges them units x rate. Or correct the latest with a reason. Audited."""
    load_stay(conn, user, stay_id)
    row = electricity.record(conn, stay_id=stay_id, read_on=body.read_on, reading=body.reading, actor_id=user.id,
                             correction_reason=body.correction_reason)
    _audit(conn, user, row)
    return _readings_out(conn, [row])[0]


@router.post("/rooms/{room_id}/meter-readings", status_code=201, response_model=MeterReading)
def record_room_meter_reading(room_id: UUID, body: ReadingIn,
                              user: CurrentUser = Depends(require("meter_readings.write")),
                              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A room's meter (the first reading is its starting reading). Units x rate is split among the room's residents by
    the days each was present since the previous reading; each share joins their Pending rent. Audited."""
    _load_room(conn, user, room_id)
    row = electricity.record(conn, room_id=room_id, read_on=body.read_on, reading=body.reading, actor_id=user.id,
                             correction_reason=body.correction_reason)
    _audit(conn, user, row)
    return _readings_out(conn, [row])[0]


class LastReading(BaseModel):
    month: date
    read_on: date
    reading: int


class PropertyMeterRow(BaseModel):
    kind: MeterKind
    room_id: UUID
    room: str
    stay_id: UUID | None = Field(description="Own meter: its resident")
    bed: str | None = Field(description="Own meter: the resident's bed")
    residents: list[str] = Field(description="First names of the current residents this meter charges")
    last: LastReading | None = Field(description="The latest reading before the month asked for")
    this_month: MeterReading | None = Field(description="The reading for the month asked for, when recorded")
    usual_units: int | None = Field(description="Usual units for the month asked for; warn above 3x")


class PropertyMeterReadings(BaseModel):
    month: date
    today: date
    metered: bool
    unit_paise: int | None
    rows: list[PropertyMeterRow] = Field(description="Room meters by room, then own meters by room and bed (a "
                                                     "property's rooms: no paging needed)")


@router.get("/properties/{property_id}/meter-readings", response_model=PropertyMeterReadings)
def property_meter_readings(property_id: UUID,
                            month: str | None = Query(default=None, pattern=MONTH_PATTERN,
                                                      description="YYYY-MM; this month by default"),
                            user: CurrentUser = Depends(require("meter_readings.read")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Every meter of a property with current residents: each room's (shared) and each resident's own, with the last
    reading and this month's, to enter many at once."""
    load_property(conn, user, property_id)
    metered, unit = _terms(conn, property_id)
    today = rent.today(conn)
    m = electricity.month_start(month) if month else today.replace(day=1)
    stays = conn.execute(
        """SELECT s.id AS stay_id, r.id AS room_id, r.label AS room, b.label AS bed,
                  split_part(res.full_name, ' ', 1) AS first_name, (o.stay_id IS NOT NULL) AS own
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id LEFT JOIN own_meter_start o ON o.stay_id = s.id
           WHERE r.property_id = %s AND s.move_out_date IS NULL ORDER BY r.label, b.label""",
        (property_id,)).fetchall() if metered else []
    meters: dict[str, dict] = {}
    for s in stays:
        if s["own"]:
            meters[f"stay:{s['stay_id']}"] = {"kind": "own", "room_id": s["room_id"], "room": s["room"],
                                              "stay_id": s["stay_id"], "bed": s["bed"], "residents": [s["first_name"]]}
        else:
            meters.setdefault(f"room:{s['room_id']}", {"kind": "room", "room_id": s["room_id"], "room": s["room"],
                                                       "stay_id": None, "bed": None, "residents": []})
            meters[f"room:{s['room_id']}"]["residents"].append(s["first_name"])
    keys = list(meters)
    last = {r["meter"]: r for r in conn.execute(
        """SELECT DISTINCT ON (meter) meter, month, read_on, reading FROM meter_readings_effective
           WHERE meter = ANY(%s) AND month < %s ORDER BY meter, month DESC""", (keys, m)).fetchall()}
    now_rows = conn.execute("SELECT * FROM meter_readings_effective WHERE meter = ANY(%s) AND month = %s",
                            (keys, m)).fetchall()
    now = {r["meter"]: o for r, o in zip(now_rows, _readings_out(conn, now_rows), strict=True)}
    rows = sorted(meters.items(), key=lambda kv: (kv[1]["room"], kv[1]["kind"] == "own", kv[1]["bed"] or ""))
    return {"month": m, "today": today, "metered": metered, "unit_paise": unit,
            "rows": [{**v, "last": last.get(k), "this_month": now.get(k),
                      "usual_units": electricity.usual_units(conn, k, m)} for k, v in rows]}


class ManyReadingIn(BaseModel):
    room_id: UUID | None = None
    stay_id: UUID | None = Field(default=None, description="An own meter's resident")
    reading: int = Field(ge=0, le=99_999_999)

    @model_validator(mode="after")
    def _one_meter(self) -> "ManyReadingIn":
        if (self.room_id is None) == (self.stay_id is None):
            raise ValueError("send room_id or stay_id")
        return self


class ManyReadingsIn(BaseModel):
    read_on: date | None = Field(default=None, description="The day the meters were read; today (IST) by default")
    readings: list[ManyReadingIn] = Field(min_length=1, max_length=500)


class NotSaved(BaseModel):
    room_id: UUID | None
    stay_id: UUID | None
    code: str = Field(description="Error code, as a single save would answer (e.g. meter_reading_decreased)")


class ManyReadingsResult(BaseModel):
    saved: list[MeterReading]
    not_saved: list[NotSaved]


@router.post("/properties/{property_id}/meter-readings", response_model=ManyReadingsResult)
def record_meter_readings(property_id: UUID, body: ManyReadingsIn,
                          user: CurrentUser = Depends(require("meter_readings.write")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Several meters' readings at once (rooms' and residents' own). Each is saved or refused on its own (refused ones
    come back with their error code); saved ones say when they are unusually high. Each saved reading is audited."""
    load_property(conn, user, property_id)
    rooms = {r["id"] for r in conn.execute("SELECT id FROM rooms WHERE property_id = %s", (property_id,))}
    stays = {r["id"] for r in conn.execute(
        """SELECT s.id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           WHERE r.property_id = %s AND s.id = ANY(%s)""",
        (property_id, [x.stay_id for x in body.readings if x.stay_id]))}
    saved, not_saved = [], []
    for x in body.readings:
        # Another property's (or operator's) room or stay: the same answer as a missing one.
        if x.room_id and x.room_id not in rooms:
            not_saved.append({"room_id": x.room_id, "stay_id": None, "code": "room_not_found"})
            continue
        if x.stay_id and x.stay_id not in stays:
            not_saved.append({"room_id": None, "stay_id": x.stay_id, "code": "stay_not_found"})
            continue
        try:
            row = electricity.record(conn, room_id=x.room_id, stay_id=x.stay_id, read_on=body.read_on,
                                     reading=x.reading, actor_id=user.id)
        except ApiError as e:
            not_saved.append({"room_id": x.room_id, "stay_id": x.stay_id, "code": e.code})
            continue
        _audit(conn, user, row)
        saved.append(row)
    return {"saved": _readings_out(conn, saved), "not_saved": not_saved}
