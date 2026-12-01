from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field

from app.auth import ANY_OPERATOR_USER, OPS, CurrentUser, load_property, require
from app.db import get_conn

router = APIRouter(tags=["inventory"])


class PropertyIn(BaseModel):
    name: str = Field(min_length=2)
    gender_policy: Literal["boys", "girls", "coed"]
    address: str
    locality: str
    city: str
    lat: float | None = Field(default=None, ge=-90, le=90, description="Stored as a PostGIS point")
    lng: float | None = Field(default=None, ge=-180, le=180)
    food_included: bool = True


class RoomIn(BaseModel):
    label: str
    floor: int = 0
    sharing: int = Field(ge=1, le=8)
    ac: bool = False
    attached_bath: bool = False
    monthly_rent_paise: int = Field(gt=0)


@router.post("/properties", status_code=201)
def create_property(body: PropertyIn, user: CurrentUser = Depends(require("owner")),
                    conn: psycopg.Connection = Depends(get_conn)):
    if (body.lat is None) != (body.lng is None):
        raise HTTPException(422, "Send both lat and lng, or neither")
    return conn.execute(
        """INSERT INTO properties (operator_id, name, gender_policy, address, locality, city,
                                   location, food_included)
           VALUES (%(op)s, %(name)s, %(gender_policy)s, %(address)s, %(locality)s, %(city)s,
                   CASE WHEN %(lat)s::float8 IS NULL THEN NULL
                        ELSE ST_SetSRID(ST_MakePoint(%(lng)s::float8, %(lat)s::float8), 4326)::geography END,
                   %(food_included)s)
           RETURNING id, operator_id, name, gender_policy::text AS gender_policy, address, locality, city,
                     ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng,
                     food_included, listed, created_at""",
        {"op": user.operator_id, **body.model_dump()},
    ).fetchone()


@router.post("/properties/{property_id}/rooms", status_code=201)
def create_room(property_id: UUID, body: RoomIn, user: CurrentUser = Depends(require("owner")),
                conn: psycopg.Connection = Depends(get_conn)):
    """Creates the room and one bed per sharing slot (A, B, C ...)."""
    load_property(conn, user, property_id)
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


@router.get("/properties/{property_id}/beds")
def bed_map(property_id: UUID, user: CurrentUser = Depends(require(*ANY_OPERATOR_USER)),
            conn: psycopg.Connection = Depends(get_conn)):
    """Bed map. Shows only the resident's first name — never personal data."""
    load_property(conn, user, property_id)
    return conn.execute(
        """SELECT bs.bed_id, bs.room_label, bs.bed_label, bs.floor, bs.sharing, bs.status,
                  bs.stay_id, split_part(r.full_name, ' ', 1) AS resident_first_name
           FROM bed_status bs LEFT JOIN residents r ON r.id = bs.resident_id
           WHERE bs.property_id = %s ORDER BY bs.floor, bs.room_label, bs.bed_label""",
        (property_id,),
    ).fetchall()


@router.get("/properties/{property_id}/vacancy")
def vacancy(property_id: UUID, user: CurrentUser = Depends(require(*ANY_OPERATOR_USER)),
            conn: psycopg.Connection = Depends(get_conn)):
    load_property(conn, user, property_id)
    return conn.execute("SELECT * FROM property_vacancy WHERE property_id = %s",
                        (property_id,)).fetchone()


@router.post("/properties/{property_id}/vacancy/confirm", status_code=201)
def confirm_vacancy(property_id: UUID, user: CurrentUser = Depends(require(*OPS)),
                    conn: psycopg.Connection = Depends(get_conn)):
    load_property(conn, user, property_id)
    conn.execute(
        "INSERT INTO vacancy_confirmations (property_id, via, confirmed_by) VALUES (%s, 'web', %s)",
        (property_id, user.id),
    )
    return conn.execute("SELECT * FROM property_vacancy WHERE property_id = %s",
                        (property_id,)).fetchone()
