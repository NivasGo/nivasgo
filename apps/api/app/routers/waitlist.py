"""Part A2 of the search/listing redesign: "Notify me" on a full room type, and saved "Distance from" places.

Personal data (who wants which room, a place someone chose): only the person sees their own rows; both are in
their data export and deleted with the account (app/privacy.py). The worker sends the notices
(notify_when_beds_open, from jobs/send_outbox.py): one when a bed opens, at most 3 per request. A request
expires 60 days after it was made, or after its 3rd notice; the worker then deletes it (expire_waitlist).
"""
from datetime import datetime
from decimal import Decimal
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Response
from pydantic import BaseModel, Field, model_validator

from app import permissions as perm
from app.auth import CurrentUser, require
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.requests import send_to_user

router = APIRouter(tags=["waitlist"])
MAX_NOTICES = 3
EXPIRY_DAYS = 60
# An entry that still counts: under 60 days old and fewer than 3 notices.
ACTIVE = f"w.created_at > now() - make_interval(days => {EXPIRY_DAYS}) AND w.notices_sent < {MAX_NOTICES}"


class WaitlistIn(BaseModel):
    property_id: UUID
    sharing: int = Field(ge=1, le=12)
    ac: bool
    attached_bath: bool
    rent_paise: int | None = Field(None, gt=0, description="The room type's rent as the listing shows it "
                                   "(rooms with the same sharing/AC/bath can differ in rent). Omitted: any rent.")


class WaitlistEntry(BaseModel):
    id: UUID
    property_id: UUID
    property_name: str
    property_slug: str
    sharing: int
    ac: bool
    attached_bath: bool
    rent_paise: int | None
    notices_sent: int = Field(description="Notices sent so far (at most 3)")
    created_at: datetime
    expires_at: datetime = Field(description="60 days after it was made (or earlier, after the 3rd notice)")


_ENTRY = """SELECT w.id, w.property_id, p.name AS property_name, p.slug AS property_slug, w.sharing, w.ac,
                   w.attached_bath, w.rent_paise, w.notices_sent, w.created_at,
                   w.created_at + make_interval(days => 60) AS expires_at
            FROM room_waitlist w JOIN properties p ON p.id = w.property_id"""


@router.post("/waitlist", response_model=WaitlistEntry, status_code=201)
def join_waitlist(body: WaitlistIn, user: CurrentUser = Depends(require(perm.WAITLIST_JOIN)),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """'Notify me' on a room type that is full. Asking again for the same room type is the same request; after it
    expired (60 days, or 3 notices) asking again starts a new one."""
    room = conn.execute(
        """SELECT count(*) FILTER (WHERE ba.status = 'available') AS available, count(*) AS beds
           FROM properties p JOIN bed_availability ba ON ba.property_id = p.id
           WHERE p.id = %s AND p.listed AND ba.sharing = %s AND ba.ac = %s AND ba.attached_bath = %s
             AND ba.status <> 'repair' AND (%s::bigint IS NULL OR ba.monthly_rent_paise = %s)""",
        (body.property_id, body.sharing, body.ac, body.attached_bath, body.rent_paise, body.rent_paise)).fetchone()
    if not room or room["beds"] == 0:
        raise ApiError(404, "listing_not_found")
    if room["available"] > 0:
        raise ApiError(409, "beds_available")
    conn.execute(
        """INSERT INTO room_waitlist (user_id, property_id, sharing, ac, attached_bath, rent_paise)
           VALUES (%s, %s, %s, %s, %s, %s)
           ON CONFLICT ON CONSTRAINT room_waitlist_one_per_room_type DO UPDATE
               SET created_at = now(), notices_sent = 0, was_available = false, last_notified_at = NULL
               WHERE room_waitlist.created_at <= now() - make_interval(days => 60)
                  OR room_waitlist.notices_sent >= 3""",
        (user.id, body.property_id, body.sharing, body.ac, body.attached_bath, body.rent_paise))
    return conn.execute(
        _ENTRY + " WHERE w.user_id = %s AND w.property_id = %s AND w.sharing = %s AND w.ac = %s "
                 "AND w.attached_bath = %s AND w.rent_paise IS NOT DISTINCT FROM %s",
        (user.id, body.property_id, body.sharing, body.ac, body.attached_bath, body.rent_paise)).fetchone()


@router.get("/waitlist", response_model=list[WaitlistEntry])
def my_waitlist(user: CurrentUser = Depends(require(perm.WAITLIST_JOIN)),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return conn.execute(_ENTRY + f" WHERE w.user_id = %s AND {ACTIVE} ORDER BY w.created_at DESC",
                        (user.id,)).fetchall()


@router.delete("/waitlist/{entry_id}", status_code=204, response_class=Response)
def leave_waitlist(entry_id: UUID, user: CurrentUser = Depends(require(perm.WAITLIST_JOIN)),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    if not conn.execute("DELETE FROM room_waitlist WHERE id = %s AND user_id = %s RETURNING id",
                        (entry_id, user.id)).fetchone():
        raise ApiError(404, "not_found")
    return Response(status_code=204)


def notify_when_beds_open(conn: psycopg.Connection) -> int:
    """One notice when a full room type gets a bed (not on every run while it stays open), at most 3 per request.
    Only listings with confirmed availability count."""
    rows = conn.execute(
        """SELECT w.id, w.user_id, w.was_available, w.notices_sent, p.name, p.slug, w.sharing, w.ac, w.attached_bath,
                  coalesce(pv.last_verified_at > now() - make_interval(days => %(fresh)s), false) AS fresh,
                  (SELECT count(*) FROM bed_availability ba
                   WHERE ba.property_id = w.property_id AND ba.sharing = w.sharing AND ba.ac = w.ac
                     AND ba.attached_bath = w.attached_bath AND ba.status = 'available'
                     AND (w.rent_paise IS NULL OR ba.monthly_rent_paise = w.rent_paise)) AS available
           FROM room_waitlist w JOIN properties p ON p.id = w.property_id
           JOIN property_vacancy pv ON pv.property_id = p.id
           WHERE p.listed AND """ + ACTIVE,
        {"fresh": settings.vacancy_fresh_days}).fetchall()
    sent = 0
    for r in rows:
        open_now = r["fresh"] and r["available"] > 0
        if open_now and not r["was_available"]:
            room = (f"{r['sharing']} sharing" + (", AC" if r["ac"] else "")
                    + (", attached bathroom" if r["attached_bath"] else ""))
            send_to_user(conn, r["user_id"], "waitlist.bed_open",
                         {"property": r["name"], "room": room,
                          "link": f"{settings.web_base_url.rstrip('/')}/listing/{r['slug']}"},
                         dedupe=f"waitlist:{r['id']}:{r['notices_sent'] + 1}")
            conn.execute("""UPDATE room_waitlist SET was_available = true, notices_sent = notices_sent + 1,
                                   last_notified_at = now() WHERE id = %s""", (r["id"],))
            sent += 1
        elif not open_now and r["was_available"]:
            conn.execute("UPDATE room_waitlist SET was_available = false WHERE id = %s", (r["id"],))
    return sent


def expire_waitlist(conn: psycopg.Connection) -> int:
    """Delete requests that have expired (60 days old, or 3 notices sent): nothing is kept longer than needed."""
    return conn.execute(f"DELETE FROM room_waitlist w WHERE NOT ({ACTIVE})").rowcount


# --- saved "Distance from" places ----------------------------------------------------------------------

class SavedPlaceIn(BaseModel):
    city_slug: str = Field(pattern=r"^[a-z0-9-]{2,40}$")
    label: str = Field(min_length=2, max_length=80)
    locality_slug: str | None = Field(default=None, pattern=r"^[a-z0-9-]{1,80}$")
    landmark_slug: str | None = Field(default=None, pattern=r"^[a-z0-9-]{1,80}$")
    lat: float | None = Field(default=None, ge=6, le=37)
    lng: float | None = Field(default=None, ge=68, le=98)

    @model_validator(mode="after")
    def _one_place(self) -> "SavedPlaceIn":
        point = self.lat is not None and self.lng is not None
        if (self.lat is None) != (self.lng is None) or [bool(self.locality_slug), bool(self.landmark_slug),
                                                         point].count(True) != 1:
            raise ApiError(422, "location_incomplete")
        return self


class SavedPlace(BaseModel):
    id: UUID
    city_slug: str
    label: str
    kind: Literal["locality", "landmark", "point"]
    locality_slug: str | None
    landmark_slug: str | None
    lat: float | None = Field(description="Rounded to 3 decimals (~100 m)")
    lng: float | None
    created_at: datetime


def _place(row: dict) -> dict:
    kind = "locality" if row["locality_slug"] else "landmark" if row["landmark_slug"] else "point"
    return row | {"kind": kind, "lat": _float(row["lat"]), "lng": _float(row["lng"])}


def _float(v: Decimal | None) -> float | None:
    return float(v) if v is not None else None


@router.get("/me/saved-places", response_model=list[SavedPlace])
def my_saved_places(user: CurrentUser = Depends(require(perm.SAVED_PLACES_MANAGE)),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    return [_place(r) for r in conn.execute(
        "SELECT * FROM saved_places WHERE user_id = %s ORDER BY created_at", (user.id,)).fetchall()]


@router.post("/me/saved-places", response_model=SavedPlace, status_code=201)
def save_place(body: SavedPlaceIn, user: CurrentUser = Depends(require(perm.SAVED_PLACES_MANAGE)),
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Save a 'Distance from' place (at most 5). A point is rounded to 3 decimals before it is stored."""
    if conn.execute("SELECT count(*) AS n FROM saved_places WHERE user_id = %s", (user.id,)).fetchone()["n"] >= 5:
        raise ApiError(409, "saved_places_full")
    row = conn.execute(
        """INSERT INTO saved_places (user_id, city_slug, label, locality_slug, landmark_slug, lat, lng)
           VALUES (%s, %s, %s, %s, %s, round(%s::numeric, 3), round(%s::numeric, 3)) RETURNING *""",
        (user.id, body.city_slug, body.label.strip(), body.locality_slug, body.landmark_slug, body.lat,
         body.lng)).fetchone()
    return _place(row)


@router.delete("/me/saved-places/{place_id}", status_code=204, response_class=Response)
def delete_saved_place(place_id: UUID, user: CurrentUser = Depends(require(perm.SAVED_PLACES_MANAGE)),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    if not conn.execute("DELETE FROM saved_places WHERE id = %s AND user_id = %s RETURNING id",
                        (place_id, user.id)).fetchone():
        raise ApiError(404, "not_found")
    return Response(status_code=204)
