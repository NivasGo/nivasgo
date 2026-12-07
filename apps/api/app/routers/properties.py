from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends
from pydantic import BaseModel, Field

from app import plan_limits
from app.auth import CurrentUser, active_operator, audit, load_property, require
from app.db import get_conn
from app.errors import ApiError
from app.idempotency import IdempotencyKey, Idempotent
from app.listings import PropertyKind

router = APIRouter(tags=["inventory"])

GenderPolicy = Literal["boys", "girls", "coed"]


class PropertyIn(BaseModel):
    """A property: name, who it's for, type and where. Give the locality as `city_slug` + `locality_slug` (the
    console's Add property, from GET /v1/cities), or as `locality` + `city` names (older clients)."""

    name: str = Field(min_length=2)
    gender_policy: GenderPolicy
    kind: PropertyKind = "pg"
    address: str
    locality: str | None = None
    city: str | None = None
    city_slug: str | None = Field(default=None, pattern=r"^[a-z0-9-]{2,40}$")
    locality_slug: str | None = Field(default=None, pattern=r"^[a-z0-9-]{2,60}$")
    lat: float | None = Field(default=None, ge=-90, le=90, description="Stored as a PostGIS point")
    lng: float | None = Field(default=None, ge=-180, le=180)
    food_included: bool = True


class Property(BaseModel):
    """Owner-side view of a property. Exact address and point are never in public endpoints."""

    id: UUID
    operator_id: UUID
    name: str
    gender_policy: GenderPolicy
    address: str
    locality: str
    city: str
    lat: float | None
    lng: float | None
    food_included: bool
    listed: bool
    created_at: datetime


class RoomIn(BaseModel):
    label: str
    floor: int = 0
    sharing: int = Field(ge=1, le=8)
    ac: bool = False
    attached_bath: bool = False
    monthly_rent_paise: int = Field(gt=0)


class BedRef(BaseModel):
    id: UUID
    label: str


class Room(BaseModel):
    id: UUID
    property_id: UUID
    floor: int
    label: str
    sharing: int
    ac: bool
    attached_bath: bool
    monthly_rent_paise: int
    beds: list[BedRef]


class BedMapEntry(BaseModel):
    """`resident_first_name` only: the bed map is visible to staff, who never see personal data."""

    bed_id: UUID
    room_label: str
    bed_label: str
    floor: int
    sharing: int
    status: Literal["vacant", "occupied", "inactive"]
    stay_id: UUID | None
    resident_first_name: str | None


class PropertyAvailability(BaseModel):
    property_id: UUID
    vacant_beds: int
    occupied_beds: int
    last_verified_at: datetime | None
    is_fresh: bool


@router.post("/properties", status_code=201, response_model=Property)
def create_property(body: PropertyIn, user: CurrentUser = Depends(require("properties.create")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A new property, within the plan's limit (409 plan_limit_properties beyond it; docs/adr/0031 §11)."""
    if (body.lat is None) != (body.lng is None):
        raise ApiError(422, "location_incomplete")
    locality_id = None
    if body.city_slug or body.locality_slug:
        loc = conn.execute("SELECT id FROM localities WHERE city_slug = %s AND slug = %s",
                           (body.city_slug, body.locality_slug)).fetchone()
        if not loc:
            raise ApiError(404, "locality_not_found")
        locality_id = loc["id"]
    elif not (body.locality and body.city):
        raise ApiError(404, "locality_not_found")
    operator_id = active_operator(user)
    plan_limits.check_addition(conn, operator_id, "properties")
    prop = conn.execute(
        """INSERT INTO properties (operator_id, name, gender_policy, kind, address, locality_id, locality, city,
                                   location, food_included)
           VALUES (%(op)s, %(name)s, %(gender_policy)s, %(kind)s, %(address)s, %(locality_id)s, %(locality)s,
                   %(city)s,
                   CASE WHEN %(lat)s::float8 IS NULL THEN NULL
                        ELSE ST_SetSRID(ST_MakePoint(%(lng)s::float8, %(lat)s::float8), 4326)::geography END,
                   %(food_included)s)
           RETURNING id, operator_id, name, gender_policy::text AS gender_policy, address, locality, city,
                     ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
                     food_included, listed, created_at""",
        {"op": operator_id, "locality_id": locality_id, **body.model_dump()},
    ).fetchone()
    audit(conn, user.id, "property.create", "property", str(prop["id"]), {"via": "console"})
    return prop


class PropertySummary(BaseModel):
    id: UUID
    operator_id: UUID
    name: str
    locality: str
    city: str
    gender_policy: GenderPolicy
    listed: bool


@router.get("/properties", response_model=list[PropertySummary])
def list_properties(user: CurrentUser = Depends(require("properties.read")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Properties of every operator the user works for (or the X-Operator-Id one)."""
    ops = [user.operator_id] if user.operator_id else list(user.operator_ids)
    return conn.execute(
        """SELECT id, operator_id, name, locality, city, gender_policy::text AS gender_policy, listed
           FROM properties WHERE operator_id = ANY(%s) ORDER BY name""", (ops,)).fetchall()


@router.post("/properties/{property_id}/rooms", status_code=201, response_model=Room)
def create_room(property_id: UUID, body: RoomIn, user: CurrentUser = Depends(require("rooms.create")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Creates the room and one bed per sharing slot (A, B, C ...), within the plan's bed limit (409
    plan_limit_beds beyond it; docs/adr/0031 §11)."""
    prop = load_property(conn, user, property_id)
    plan_limits.check_addition(conn, prop["operator_id"], "beds", body.sharing)
    room = conn.execute(
        """INSERT INTO rooms (property_id, floor, label, sharing, ac, attached_bath, monthly_rent_paise)
           VALUES (%s, %s, %s, %s, %s, %s, %s) RETURNING *""",
        (property_id, body.floor, body.label, body.sharing, body.ac, body.attached_bath,
         body.monthly_rent_paise),
    ).fetchone()
    beds = [
        conn.execute("INSERT INTO beds (room_id, label) VALUES (%s, %s) RETURNING id, label",
                     (room["id"], chr(ord("A") + i))).fetchone()
        for i in range(body.sharing)
    ]
    return {**room, "beds": beds}


@router.get("/properties/{property_id}/beds", response_model=list[BedMapEntry])
def bed_map(property_id: UUID, user: CurrentUser = Depends(require("properties.read")),
            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Bed map. Shows only the resident's first name — never personal data."""
    load_property(conn, user, property_id)
    return conn.execute(
        """SELECT bs.bed_id, bs.room_label, bs.bed_label, bs.floor, bs.sharing, bs.status,
                  bs.stay_id, split_part(r.full_name, ' ', 1) AS resident_first_name
           FROM bed_status bs LEFT JOIN residents r ON r.id = bs.resident_id
           WHERE bs.property_id = %s ORDER BY bs.floor, bs.room_label, bs.bed_label""",
        (property_id,),
    ).fetchall()


@router.get("/properties/{property_id}/vacancy", response_model=PropertyAvailability)
def vacancy(property_id: UUID, user: CurrentUser = Depends(require("properties.read")),
            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    return conn.execute("SELECT * FROM property_vacancy WHERE property_id = %s",
                        (property_id,)).fetchone()


@router.post("/properties/{property_id}/vacancy/confirm", status_code=201, response_model=PropertyAvailability)
def confirm_vacancy(property_id: UUID, idempotency_key: IdempotencyKey = None,
                    user: CurrentUser = Depends(require("properties.manage")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    idem = Idempotent(conn, user, idempotency_key, "confirm_vacancy", {"property_id": property_id})
    if (done := idem.replay()) is not None:
        return done
    conn.execute(
        "INSERT INTO vacancy_confirmations (property_id, via, confirmed_by) VALUES (%s, 'web', %s)",
        (property_id, user.id),
    )
    return idem.save(conn.execute("SELECT * FROM property_vacancy WHERE property_id = %s",
                                  (property_id,)).fetchone())
