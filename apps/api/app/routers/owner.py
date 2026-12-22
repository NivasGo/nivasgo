"""Owner console (phase 5): listing editing, beds, residents, notice, consent for move-in, dashboard,
reports, exports, reminders and onboarding. Scoping: load_property / operator checks on every route
(another operator gets 404). Staff see bed status with first names only. Every read of resident
data and every export is written to audit_log."""
import csv
import io
from datetime import UTC, date, datetime, time, timedelta
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query, Request
from fastapi.responses import Response
from psycopg.types.json import Jsonb
from pydantic import BaseModel, Field, field_validator, model_validator

from app import (
    accounts,
    book,
    clock,
    consent,
    datefmt,
    electricity,
    flags,
    listings,
    payments,
    pdf,
    photo_edits,
    plan_limits,
)
from app import permissions as perm
from app import requests as rq
from app import upi_payments as upi
from app.auth import (
    CurrentUser,
    active_operator,
    audit,
    client_ip,
    load_property,
    load_stay,
    require,
    require_authenticated,
)
from app.config import settings
from app.db import get_conn
from app.electricity import PendingParts
from app.errors import ApiError
from app.idempotency import IdempotencyKey, Idempotent
from app.integrations import maps
from app.languages import Language
from app.listings import PropertyKind
from app.notifications import notify
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.pdf_text import label
from app.photo_edits import EditsIn, PhotoEditState
from app.requests import fmt_paise, now_ist
from app.routers import tasks as task_routes
from app.routers import waitlist
from app.routers.stays import MoveOutSettlement, move_out_settlement
from app.routers.tasks import TaskOut
from app.security import ratelimit
from app.uploads import attach_check

router = APIRouter(tags=["owner"])

Amenity = listings.Amenity
Rule = Literal["no_cooking_in_rooms", "no_smoking", "no_alcohol", "id_required", "no_overnight_guests", "no_pets"]
Meal = Literal["breakfast", "lunch", "dinner"]
Include = Literal["food", "wifi", "housekeeping", "electricity", "water", "laundry"]
Day = Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"]


def _today() -> date:
    return now_ist().date()


# --- consent at move-in -----------------------------------------------------------------------------

class ConsentStart(BaseModel):
    property_id: UUID
    phone: str = Field(pattern=r"^\+91[6-9]\d{9}$")
    language: Language = "te"


class ConsentChallenge(BaseModel):
    challenge_id: UUID
    verified: bool


class ConsentCode(BaseModel):
    code: str = Field(pattern=r"^\d{6}$")


@router.post("/move-in/consent", status_code=201, response_model=ConsentChallenge)
def start_move_in_consent(body: ConsentStart, user: CurrentUser = Depends(require("residents.manage")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Sends the privacy notice summary and a 6-digit code to the resident's phone."""
    p = load_property(conn, user, body.property_id)
    cid = consent.start(conn, operator_id=p["operator_id"], property_id=p["id"], property_name=p["name"],
                        phone=body.phone, language=body.language, actor_id=user.id)
    audit(conn, user.id, "consent.start", "consent_challenge", str(cid), {"property_id": str(p["id"])})
    return {"challenge_id": cid, "verified": False}


@router.post("/move-in/consent/{challenge_id}/verify", response_model=ConsentChallenge)
def verify_move_in_consent(challenge_id: UUID, body: ConsentCode,
                           user: CurrentUser = Depends(require("residents.manage")),
                           conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The resident tells the warden the code they received; 5 wrong tries end the code."""
    row = consent.verify(conn, challenge_id, user.operator_ids, body.code)
    return {"challenge_id": row["id"], "verified": True}


class PaperConsentIn(BaseModel):
    upload_id: UUID = Field(description="Completed upload (purpose consent_form) of the signed form, for the stay's "
                                        "property")
    language: Language | None = Field(default=None, description="The language of the signed form; default: the "
                                                                 "resident's message language")


class ResidentConsent(BaseModel):
    consent_method: Literal["otp", "legacy", "paper", "invite_link", "pending"]
    consent_version: str | None
    consent_at: datetime | None
    consent_language: Language | None = Field(description="The language the notice was shown in; null while pending "
                                                           "or for consents recorded before this was stored")


@router.post("/stays/{stay_id}/consent/paper", response_model=ResidentConsent)
def record_paper_consent(stay_id: UUID, body: PaperConsentIn, user: CurrentUser = Depends(require("residents.manage")),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"Consent given on paper" after move-in, for a resident whose consent is pending: the photo of the signed form
    (private; read through GET /v1/files/{id}). 409 consent_already_given when consent is already recorded."""
    stay = load_stay(conn, user, stay_id)
    res = conn.execute("SELECT id, anonymized_at, language FROM residents WHERE id = %s FOR UPDATE",
                       (stay["resident_id"],)).fetchone()
    if res["anonymized_at"] is not None:
        raise ApiError(404, "stay_not_found")
    attach_check(conn, body.upload_id, "consent_form", stay["property_id"])
    return consent.record(conn, res["id"], method="paper", actor_id=user.id, language=body.language or res["language"],
                          upload_id=body.upload_id, stay_id=stay_id)


# --- notice ------------------------------------------------------------------------------------------

class NoticeIn(BaseModel):
    expected_move_out_date: date


class NoticeOut(BaseModel):
    stay_id: UUID
    notice_given_on: date
    expected_move_out_date: date


@router.post("/stays/{stay_id}/notice", response_model=NoticeOut)
def give_notice(stay_id: UUID, body: NoticeIn, idempotency_key: IdempotencyKey = None,
                user: CurrentUser = Depends(require("residents.manage")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Resident gave notice: the bed shows "On notice" and is available from the move-out date."""
    idem = Idempotent(conn, user, idempotency_key, "give_notice", {"stay_id": stay_id, **body.model_dump()})
    s = conn.execute(
        """SELECT s.id, s.move_in_date, s.move_out_date, p.operator_id FROM stays s JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id WHERE s.id = %s""",
        (stay_id,)).fetchone()
    if not s or s["operator_id"] not in user.operator_ids:
        raise ApiError(404, "stay_not_found")
    if (done := idem.replay()) is not None:
        return done
    if s["move_out_date"] is not None:
        raise ApiError(409, "stay_closed")
    if not _today() <= body.expected_move_out_date <= _today() + timedelta(days=120):
        raise ApiError(422, "validation_failed", "Move-out date must be within the next 120 days")
    row = conn.execute(
        """UPDATE stays SET notice_given_on = %s, expected_move_out_date = %s WHERE id = %s
           RETURNING id AS stay_id, notice_given_on, expected_move_out_date""",
        (_today(), body.expected_move_out_date, stay_id)).fetchone()
    audit(conn, user.id, "stay.notice", "stay", str(stay_id), {"expected": str(body.expected_move_out_date)})
    return idem.save(row)


# --- listing editing ---------------------------------------------------------------------------------

class MealDayIn(BaseModel):
    breakfast: str | None = Field(default=None, max_length=80)
    lunch: str | None = Field(default=None, max_length=80)
    dinner: str | None = Field(default=None, max_length=80)


class ListingEdit(BaseModel):
    name: str | None = Field(default=None, min_length=3, max_length=80)
    kind: PropertyKind | None = None
    gender_policy: Literal["boys", "girls", "coed"] | None = None
    description: str | None = Field(default=None, max_length=2000)
    address: str | None = Field(default=None, min_length=5, max_length=300)
    locality_slug: str | None = Field(default=None, pattern=r"^[a-z0-9-]{2,60}$")
    city_slug: str | None = Field(default=None, pattern=r"^[a-z0-9-]{2,40}$")
    lat: float | None = Field(default=None, ge=6, le=37)
    lng: float | None = Field(default=None, ge=68, le=98)
    food_included: bool | None = None
    veg_only: bool | None = None
    meals: list[Meal] | None = None
    food_menu: dict[Day, MealDayIn] | None = None
    amenities: list[Amenity] | None = None
    house_rules: list[Rule] | None = None
    gate_closes_at: time | None = None
    visitors_until: time | None = None
    notice_days: int | None = Field(default=None, ge=0, le=90)
    operating_since: int | None = Field(default=None, ge=1950, le=2100)
    manager_display_name: str | None = Field(default=None, min_length=2, max_length=40)
    rent_includes: list[Include] | None = None
    booking_amount_paise: int | None = Field(default=None, ge=0, le=5_000_000)
    contact_phone: str | None = Field(default=None, pattern=r"^\+91[6-9]\d{9}$")
    video_visits: bool | None = None
    electricity: Literal["included", "metered", "fixed"] | None = None
    electricity_fixed_paise: int | None = Field(default=None, gt=0, le=2_000_000,
                                                description="'fixed': the amount a month")
    electricity_unit_paise: int | None = Field(default=None, gt=0, le=10_000,
                                               description="'metered': optional rate per unit (kWh)")
    warden_on_site: bool | None = None
    visitors_from: time | None = None

    @model_validator(mode="after")
    def _electricity(self) -> "ListingEdit":
        """Electricity terms and their amounts go together: a fixed amount only for 'fixed' (and then
        required), a unit rate only for 'metered'."""
        sent = self.model_fields_set
        amounts = {"electricity_fixed_paise", "electricity_unit_paise"} & sent
        if amounts and "electricity" not in sent:
            raise ApiError(422, "electricity_terms")
        if "electricity" in sent:
            if self.electricity == "fixed" and self.electricity_fixed_paise is None:
                raise ApiError(422, "electricity_terms")
            if self.electricity != "fixed":
                self.electricity_fixed_paise = None
            if self.electricity != "metered":
                self.electricity_unit_paise = None
            self.model_fields_set.update({"electricity_fixed_paise", "electricity_unit_paise"})
        return self


class OwnLocation(BaseModel):
    lat: float
    lng: float


class PropertySettings(BaseModel):
    id: UUID
    slug: str
    name: str
    kind: str
    gender_policy: str
    description: str | None
    address: str
    locality_slug: str
    city_slug: str
    has_location: bool
    location: OwnLocation | None = Field(
        description="The exact pin, for the owner's own operator only (never on public endpoints; ADR 0016)")
    listed: bool
    suspension_reason: str | None = Field(description="Set while NivasGo has suspended the listing: why")
    food_included: bool
    veg_only: bool
    meals: list[str]
    food_menu: dict[Day, MealDayIn] | None
    amenities: list[str]
    house_rules: list[str]
    gate_closes_at: time | None
    visitors_until: time | None
    notice_days: int
    operating_since: int | None
    manager_display_name: str | None
    rent_includes: list[str]
    booking_amount_paise: int
    contact_phone: str | None
    video_visits: bool
    electricity: Literal["included", "metered", "fixed"]
    electricity_fixed_paise: int | None
    electricity_unit_paise: int | None
    warden_on_site: bool
    visitors_from: time | None
    updated_at: datetime


def _settings(conn, property_id: UUID) -> dict:
    row = conn.execute(
        """SELECT p.*, p.kind::text AS kind, p.gender_policy::text AS gender_policy, l.slug AS locality_slug,
                  l.city_slug, p.location IS NOT NULL AS has_location,
                  ST_Y(p.location::geometry) AS loc_lat, ST_X(p.location::geometry) AS loc_lng
           FROM properties p JOIN localities l ON l.id = p.locality_id WHERE p.id = %s""", (property_id,)).fetchone()
    lat, lng = row.pop("loc_lat"), row.pop("loc_lng")
    row["location"] = {"lat": lat, "lng": lng} if lat is not None and lng is not None else None
    return row


@router.get("/properties/{property_id}/settings", response_model=PropertySettings)
def property_settings(property_id: UUID, user: CurrentUser = Depends(require("properties.manage")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    return _settings(conn, property_id)


@router.patch("/properties/{property_id}", response_model=PropertySettings)
def edit_property(property_id: UUID, body: ListingEdit, user: CurrentUser = Depends(require("properties.manage")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Edit the listing. Only fields sent are changed. Moving the pin re-fuzzes the public location."""
    p = load_property(conn, user, property_id)
    fields = body.model_dump(exclude_unset=True)
    if ("lat" in fields) != ("lng" in fields):
        raise ApiError(422, "location_incomplete")
    if "electricity" in fields and "rent_includes" in fields:
        # The electricity terms decide whether "electricity" is in rent_includes (the database trigger only
        # lets rent_includes decide when the terms are not sent, for older clients).
        fields["rent_includes"] = [x for x in fields["rent_includes"] if x != "electricity"] + (
            ["electricity"] if fields["electricity"] == "included" else [])
    sets, params = [], {"id": property_id}
    if "locality_slug" in fields or "city_slug" in fields:
        city = fields.pop("city_slug", None) or conn.execute(
            "SELECT city_slug FROM localities WHERE id = %s", (p["locality_id"],)).fetchone()["city_slug"]
        loc = conn.execute("SELECT id FROM localities WHERE city_slug = %s AND slug = %s",
                           (city, fields.pop("locality_slug", None))).fetchone()
        if not loc:
            raise ApiError(404, "locality_not_found")
        sets.append("locality_id = %(locality_id)s")
        params["locality_id"] = loc["id"]
    if "lat" in fields:
        lat, lng = fields.pop("lat"), fields.pop("lng")
        sets.append("location = CASE WHEN %(lat)s::float8 IS NULL THEN NULL "
                    "ELSE ST_SetSRID(ST_MakePoint(%(lng)s, %(lat)s), 4326)::geography END")
        params |= {"lat": lat, "lng": lng}
    for k, v in fields.items():
        sets.append(f"{k} = %({k})s")
        params[k] = Jsonb({d: m for d, m in v.items()}) if k == "food_menu" and v is not None else v
    if sets:
        sets.append("updated_at = now()")
        try:
            with conn.transaction():
                # SQL text from fixed fragments: column names are the request model's own field names; values are
                # parameters.
                # nosemgrep: nivasgo-sql-built-with-string-formatting
                conn.execute(f"UPDATE properties SET {', '.join(sets)} WHERE id = %(id)s", params)  # noqa: S608
        except psycopg.errors.CheckViolation as e:
            # The database's rule (migration 037): a veg-only listing has no non-veg dishes on its menu.
            if e.diag.constraint_name == "properties_veg_only_menu":
                raise ApiError(422, "veg_only_menu_has_non_veg") from None
            raise
        audit(conn, user.id, "property.edit", "property", str(property_id), {"fields": sorted(body.model_fields_set)})
    return _settings(conn, property_id)


class GeocodeIn(BaseModel):
    address: str = Field(min_length=5, max_length=300)


class GeocodeResult(BaseModel):
    name: str
    lat: float
    lng: float


@router.post("/properties/{property_id}/geocode", response_model=list[GeocodeResult])
def geocode_address(property_id: UUID, body: GeocodeIn, user: CurrentUser = Depends(require("properties.manage")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Candidate points for an address (the owner confirms one; nothing is stored here)."""
    p = load_property(conn, user, property_id)
    city = conn.execute("SELECT c.slug, c.name FROM cities c JOIN localities l ON l.city_slug = c.slug "
                        "WHERE l.id = %s", (p["locality_id"],)).fetchone()
    return [{"name": s.name, "lat": s.lat, "lng": s.lng}
            for s in maps.geocode(conn, body.address, city=city) if s.lat is not None]


class PublishResult(BaseModel):
    listed: bool
    missing: list[Literal["rooms", "photos", "location", "owner_email"]] = Field(
        description="owner_email: the business needs an owner with a verified email (and mobile)")


@router.post("/properties/{property_id}/publish", response_model=PublishResult)
def publish_listing(property_id: UUID, listed: bool = Query(default=True),
                    user: CurrentUser = Depends(require("listings.publish")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Show the PG in search (needs at least one room and one approved photo) or hide it. Showing it needs your own
    email verified first (403 email_not_verified, docs/adr/0036 §5); hiding never does."""
    p = load_property(conn, user, property_id)
    if listed and p["suspended_at"]:
        raise ApiError(409, "listing_suspended")  # only a moderator can lift a suspension
    if listed:
        accounts.require_verified_email(conn, user.id)
    missing = []
    if listed:
        if not conn.execute("SELECT 1 FROM rooms WHERE property_id = %s", (property_id,)).fetchone():
            missing.append("rooms")
        if not conn.execute("SELECT 1 FROM photos WHERE property_id = %s AND status = 'approved' "
                            "AND purpose = 'listing_photo'", (property_id,)).fetchone():
            missing.append("photos")
        if not conn.execute(
                """SELECT 1 FROM role_grants g JOIN users u ON u.id = g.user_id
                   WHERE g.operator_id = %s AND g.role = 'owner' AND g.revoked_at IS NULL AND u.active
                     AND u.phone IS NOT NULL AND u.email_verified_at IS NOT NULL""",
                (p["operator_id"],)).fetchone():
            missing.append("owner_email")  # the database refuses it too (listing_needs_verified_owner)
    if not missing:
        conn.execute("UPDATE properties SET listed = %s, updated_at = now() WHERE id = %s", (listed, property_id))
        audit(conn, user.id, "property.publish" if listed else "property.unpublish", "property", str(property_id))
    listed_now = conn.execute("SELECT listed FROM properties WHERE id = %s", (property_id,)).fetchone()["listed"]
    return {"listed": listed_now, "missing": missing}


# --- visit hours -------------------------------------------------------------------------------------

class VisitHour(BaseModel):
    weekday: int = Field(ge=1, le=7, description="1 = Monday ... 7 = Sunday")
    starts: time
    ends: time

    @field_validator("ends")
    @classmethod
    def after_start(cls, v: time, info) -> time:
        if "starts" in info.data and v <= info.data["starts"]:
            raise ValueError("ends must be after starts")
        return v


class VisitHours(BaseModel):
    hours: list[VisitHour] = Field(max_length=21, description="Empty = default hours (10-1 and 5-8 daily)")


@router.get("/properties/{property_id}/visit-hours", response_model=VisitHours)
def get_visit_hours(property_id: UUID, user: CurrentUser = Depends(require("properties.manage")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    rows = conn.execute("SELECT weekday, starts, ends FROM property_visit_hours WHERE property_id = %s "
                        "ORDER BY weekday, starts", (property_id,)).fetchall()
    return {"hours": rows}


@router.put("/properties/{property_id}/visit-hours", response_model=VisitHours)
def set_visit_hours(property_id: UUID, body: VisitHours, user: CurrentUser = Depends(require("properties.manage")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    conn.execute("DELETE FROM property_visit_hours WHERE property_id = %s", (property_id,))
    for h in body.hours:
        conn.execute("INSERT INTO property_visit_hours VALUES (%s, %s, %s, %s) ON CONFLICT DO NOTHING",
                     (property_id, h.weekday, h.starts, h.ends))
    audit(conn, user.id, "property.visit_hours", "property", str(property_id), {"slots": len(body.hours)})
    return get_visit_hours(property_id, user, conn)


# --- rooms and beds ----------------------------------------------------------------------------------

class RoomEdit(BaseModel):
    label: str | None = Field(default=None, min_length=1, max_length=20)
    floor: int | None = Field(default=None, ge=-2, le=50)
    ac: bool | None = None
    attached_bath: bool | None = None
    monthly_rent_paise: int | None = Field(default=None, gt=0, le=10_000_000)
    deposit_paise: int | None = Field(default=None, ge=0, le=50_000_000)


class RoomOut(BaseModel):
    id: UUID
    property_id: UUID
    label: str
    floor: int
    sharing: int
    ac: bool
    attached_bath: bool
    monthly_rent_paise: int
    deposit_paise: int | None


def _room(conn, user: CurrentUser, room_id: UUID) -> dict:
    row = conn.execute("SELECT r.*, p.operator_id FROM rooms r JOIN properties p ON p.id = r.property_id "
                       "WHERE r.id = %s", (room_id,)).fetchone()
    if not row or row["operator_id"] not in user.operator_ids:
        raise ApiError(404, "room_not_found")
    return row


@router.patch("/rooms/{room_id}", response_model=RoomOut)
def edit_room(room_id: UUID, body: RoomEdit, user: CurrentUser = Depends(require("properties.manage")),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Rent changes apply to new move-ins; current residents keep the rent on their stay."""
    _room(conn, user, room_id)
    fields = body.model_dump(exclude_unset=True)
    if fields:
        sets = ", ".join(f"{k} = %({k})s" for k in fields)
        try:
            conn.execute(f"UPDATE rooms SET {sets} WHERE id = %(id)s", fields | {"id": room_id})  # noqa: S608
        except psycopg.errors.UniqueViolation as e:
            raise ApiError(409, "conflict", "Another room has this label") from e
        audit(conn, user.id, "room.edit", "room", str(room_id), {"fields": sorted(fields)})
    return conn.execute("SELECT * FROM rooms WHERE id = %s", (room_id,)).fetchone()


class BedIn(BaseModel):
    label: str = Field(min_length=1, max_length=4, pattern=r"^[A-Za-z0-9]+$")


class BedOut(BaseModel):
    id: UUID
    room_id: UUID
    label: str
    active: bool


@router.post("/rooms/{room_id}/beds", status_code=201, response_model=BedOut)
def add_bed(room_id: UUID, body: BedIn, user: CurrentUser = Depends(require("properties.manage")),
            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Adds a bed (sharing goes up by one), within the plan's bed limit (409 plan_limit_beds beyond it)."""
    room = _room(conn, user, room_id)
    if room["sharing"] >= 8:
        raise ApiError(422, "validation_failed", "A room has at most 8 beds")
    plan_limits.check_addition(conn, room["operator_id"], "beds")
    try:
        bed = conn.execute("INSERT INTO beds (room_id, label) VALUES (%s, %s) RETURNING *",
                           (room_id, body.label.upper())).fetchone()
    except psycopg.errors.UniqueViolation as e:
        raise ApiError(409, "conflict", "This room already has that bed") from e
    conn.execute("UPDATE rooms SET sharing = sharing + 1 WHERE id = %s", (room_id,))
    audit(conn, user.id, "bed.add", "bed", str(bed["id"]))
    return bed


class BedEdit(BaseModel):
    active: bool = Field(description="false = Repair (not rentable)")


@router.patch("/beds/{bed_id}", response_model=BedOut)
def edit_bed(bed_id: UUID, body: BedEdit, user: CurrentUser = Depends(require("properties.manage")),
             conn: psycopg.Connection = Depends(get_conn, scope="function")):
    bed = conn.execute(
        """SELECT b.*, ba.status, p.operator_id FROM beds b JOIN bed_availability ba ON ba.bed_id = b.id
           JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id WHERE b.id = %s""",
        (bed_id,)).fetchone()
    if not bed or bed["operator_id"] not in user.operator_ids:
        raise ApiError(404, "bed_not_found")
    if not body.active and bed["status"] in ("occupied", "on_notice", "held"):
        raise ApiError(409, "bed_not_available", "Someone lives in or holds this bed")
    row = conn.execute("UPDATE beds SET active = %s WHERE id = %s RETURNING *", (body.active, bed_id)).fetchone()
    audit(conn, user.id, "bed.repair" if not body.active else "bed.available", "bed", str(bed_id))
    return row


# --- bed map -----------------------------------------------------------------------------------------

class MapBed(BaseModel):
    bed_id: UUID
    label: str
    status: Literal["available", "held", "occupied", "on_notice", "repair"]
    resident_first_name: str | None = Field(description="First name only (staff see this too)")
    stay_id: UUID | None = Field(description="Owners and wardens only")
    pending_rent_paise: int | None = Field(description="Owners and wardens only")
    available_from: date | None


class MapRoom(BaseModel):
    room_id: UUID
    label: str
    floor: int
    sharing: int
    ac: bool
    attached_bath: bool
    monthly_rent_paise: int
    deposit_paise: int = Field(description="The room's deposit (one month's rent unless the owner set one)")
    beds: list[MapBed]


class BedMap(BaseModel):
    property_id: UUID
    rooms: list[MapRoom]
    counts: dict[str, int]


@router.get("/properties/{property_id}/bed-map", response_model=BedMap)
def property_bed_map(property_id: UUID, user: CurrentUser = Depends(require("properties.read")),
            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    prop = load_property(conn, user, property_id)
    full = user.can(perm.RESIDENTS_READ, operator_id=prop["operator_id"])
    rows = conn.execute(
        """SELECT ba.*, split_part(res.full_name, ' ', 1) AS first_name, sb.rent_outstanding_paise AS pending
           FROM bed_availability ba
           LEFT JOIN stays s ON s.id = ba.stay_id
           LEFT JOIN residents res ON res.id = s.resident_id
           LEFT JOIN stay_balances sb ON sb.stay_id = ba.stay_id
           WHERE ba.property_id = %s ORDER BY ba.floor, ba.room_label, ba.bed_label""", (property_id,)).fetchall()
    rooms: dict[UUID, dict] = {}
    counts = {"available": 0, "held": 0, "occupied": 0, "on_notice": 0, "repair": 0}
    for r in rows:
        room = rooms.setdefault(r["room_id"], {
            "room_id": r["room_id"], "label": r["room_label"], "floor": r["floor"], "sharing": r["sharing"],
            "ac": r["ac"], "attached_bath": r["attached_bath"], "monthly_rent_paise": r["monthly_rent_paise"],
            "deposit_paise": r["deposit_paise"], "beds": []})
        counts[r["status"]] += 1
        room["beds"].append({
            "bed_id": r["bed_id"], "label": r["bed_label"], "status": r["status"],
            "resident_first_name": r["first_name"] if r["stay_id"] else None,
            "stay_id": r["stay_id"] if full else None,
            "pending_rent_paise": int(r["pending"] or 0) if full and r["stay_id"] else None,
            "available_from": r["available_from"]})
    return {"property_id": property_id, "rooms": list(rooms.values()), "counts": counts}


# --- residents ---------------------------------------------------------------------------------------

class ResidentRow(BaseModel):
    resident_id: UUID
    stay_id: UUID
    stay_ref: str = Field(description="Readable move-in reference (MI-)")
    full_name: str
    phone: str
    room_label: str
    bed_label: str
    move_in_date: date
    move_out_date: date | None
    expected_move_out_date: date | None
    rent_paise: int
    pending_rent_paise: int
    deposit_held_paise: int
    police_verification: str
    consent_method: Literal["otp", "legacy", "paper", "invite_link", "pending"] = Field(
        description="How the resident's consent to the privacy notice was given; pending: not yet (the invite link "
                    "asks for it)")


class ResidentPage(Page[ResidentRow]):
    pass


_RESIDENT_ROWS = """
    SELECT res.id AS resident_id, s.id AS stay_id, s.ref AS stay_ref, res.full_name, res.phone, r.label AS room_label,
           b.label AS bed_label, s.move_in_date, s.move_out_date, s.expected_move_out_date, s.rent_paise,
           coalesce(sb.rent_outstanding_paise, 0)::bigint AS pending_rent_paise,
           coalesce(sb.deposit_held_paise, 0)::bigint AS deposit_held_paise,
           res.police_verification::text AS police_verification, res.consent_method
    FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
    JOIN rooms r ON r.id = b.room_id LEFT JOIN stay_balances sb ON sb.stay_id = s.id
"""


@router.get("/properties/{property_id}/residents", response_model=ResidentPage)
def list_residents(property_id: UUID, state: Literal["current", "past"] = "current",
                   page: PageParams = Depends(page_params), user: CurrentUser = Depends(require("residents.read")),
                   conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Residents of a PG (current, or who moved out). Audited."""
    load_property(conn, user, property_id)
    after = decode_cursor(page.cursor, scope=f"residents:{state}")
    rows = conn.execute(
        _RESIDENT_ROWS + """
        WHERE r.property_id = %(p)s AND (s.move_out_date IS NULL) = (%(state)s = 'current')
          AND (%(a)s::text IS NULL OR (r.label, b.label, s.id::text) > (%(a)s, %(b)s, %(i)s))
        ORDER BY r.label, b.label, s.id::text LIMIT %(n)s""",
        {"p": property_id, "state": state, "a": after[0] if after else None, "b": after[1] if after else None,
         "i": after[2] if after else None, "n": page.limit + 1}).fetchall()
    result = make_page(rows, page.limit, scope=f"residents:{state}",
                       key=lambda r: [r["room_label"], r["bed_label"], str(r["stay_id"])])
    audit(conn, user.id, "residents.list", "property", str(property_id), {"count": len(result["items"])})
    return result


class IdDocument(BaseModel):
    upload_id: UUID
    doc_kind: str
    created_at: datetime


def online_deposit_refundable(conn: psycopg.Connection, stay_id: UUID) -> int:
    """The deposit paid through the gateway that a move-out can still send back online, as move_out checks it: the
    latest paid gateway deposit order; one refund per order (a failed one doesn't count); never after a lost
    chargeback. A refund the gateway already made whose move-out was lost (not in the ledger) is reused by move_out
    for the same amount only, so that amount is offered (never UPI/cash/bank on top of it)."""
    row = conn.execute(
        """SELECT o.amount_paise, r.amount_paise AS refund_paise,
                  EXISTS (SELECT 1 FROM ledger_entries le WHERE le.stay_id = %(s)s AND le.entry_type = 'deposit_refund'
                          AND le.external_ref = r.ref) AS refund_in_ledger
           FROM payment_orders o
           LEFT JOIN refunds r ON r.payment_order_id = o.id AND r.status <> 'failed'
           WHERE o.id = (SELECT id FROM payment_orders WHERE stay_id = %(s)s AND purpose = 'deposit' AND status = 'paid'
                           AND payment_method = 'gateway' ORDER BY paid_at DESC LIMIT 1)
             AND NOT EXISTS (SELECT 1 FROM payment_disputes d WHERE d.payment_order_id = o.id AND d.status = 'lost')""",
        {"s": stay_id}).fetchone()
    if row is None:
        return 0
    if row["refund_paise"] is None:
        return row["amount_paise"]
    return 0 if row["refund_in_ledger"] else row["refund_paise"]


class ResidentDetail(BaseModel):
    resident: ResidentRow
    gender: str
    id_type: str
    id_masked: str
    permanent_address: str
    occupation: str | None
    employer_or_institute: str | None
    emergency_contact_name: str
    emergency_contact_phone: str
    consent_version: str | None = Field(description="The privacy notice accepted; null while consent is pending")
    consent_at: datetime | None
    consent_language: Language | None = Field(
        default=None, description="The language the notice was shown in (en/te/hi); null while pending or for older "
                                  "consents")
    consent_upload_id: UUID | None = Field(
        description="Paper consent: the signed form's photo, read through GET /v1/files/{id} (audited)")
    id_documents: list[IdDocument]
    settlement: MoveOutSettlement | None = Field(
        default=None, description="After move-out only: rent, deposit held, deductions with reasons and refund")
    online_refund_max_paise: int = Field(
        default=0, description="Before move-out: how much of the deposit refund can go back online (refund_method "
                               "online), i.e. the deposit the resident paid through the gateway; 0 when it wasn't, "
                               "it was already refunded or lost in a chargeback, or this user may not refund")


@router.get("/stays/{stay_id}/resident", response_model=ResidentDetail)
def resident_detail(stay_id: UUID, user: CurrentUser = Depends(require("residents.read")),
                    conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Full resident record for a stay. Every read is audit-logged."""
    row = conn.execute(_RESIDENT_ROWS + " JOIN properties p ON p.id = r.property_id WHERE s.id = %s",
                       (stay_id,)).fetchone()
    owner = conn.execute("SELECT p.operator_id FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r "
                         "ON r.id = b.room_id JOIN properties p ON p.id = r.property_id WHERE s.id = %s",
                         (stay_id,)).fetchone()
    if not row or owner["operator_id"] not in user.operator_ids:
        raise ApiError(404, "stay_not_found")
    res = conn.execute("SELECT * FROM residents WHERE id = %s", (row["resident_id"],)).fetchone()
    docs = conn.execute("""SELECT id AS upload_id, doc_kind, created_at FROM uploads
                           WHERE resident_id = %s AND purpose = 'id_document' AND status IN ('uploaded', 'processed')
                           ORDER BY created_at DESC""", (row["resident_id"],)).fetchall()
    audit(conn, user.id, "resident.read", "resident", str(row["resident_id"]), {"stay_id": str(stay_id)})
    settlement = move_out_settlement(conn, stay_id, row["move_out_date"]) if row["move_out_date"] else None
    online_max = 0
    if not row["move_out_date"] and user.can("ledger.reverse", operator_id=owner["operator_id"]):
        online_max = online_deposit_refundable(conn, stay_id)
    return {"resident": row, "id_documents": docs, "settlement": settlement, "online_refund_max_paise": online_max,
            **{k: res[k] for k in ("gender", "id_masked", "permanent_address", "occupation", "employer_or_institute",
                                   "emergency_contact_name", "emergency_contact_phone", "consent_version",
                                   "consent_at", "consent_language", "consent_upload_id")},
            "id_type": str(res["id_type"])}


class PoliceVerification(BaseModel):
    status: Literal["not_started", "submitted", "verified", "rejected"]


@router.put("/stays/{stay_id}/police-verification", response_model=ResidentRow)
def set_police_verification(stay_id: UUID, body: PoliceVerification, idempotency_key: IdempotencyKey = None,
                            user: CurrentUser = Depends(require("residents.manage")),
                            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    detail = resident_detail(stay_id, user, conn)
    idem = Idempotent(conn, user, idempotency_key, "set_police_verification",
                      {"stay_id": stay_id, **body.model_dump()})
    if (done := idem.replay()) is not None:
        return done
    conn.execute("UPDATE residents SET police_verification = %s WHERE id = %s",
                 (body.status, detail["resident"]["resident_id"]))
    audit(conn, user.id, "resident.police_verification", "resident", str(detail["resident"]["resident_id"]),
          {"status": body.status})
    return idem.save(detail["resident"] | {"police_verification": body.status})


# --- photos ------------------------------------------------------------------------------------------

class PhotoEdit(BaseModel):
    """Label, order and/or the picture edits. Edits are parameters: the server renders them from the private
    master. Edits on an approved photo send the new version to review; the old photo stays public until then."""
    label: Literal["room", "bathroom", "food", "building", "other"] | None = None
    sort_order: int | None = Field(default=None, ge=0, le=100)
    edits: EditsIn | None = Field(default=None, description="The complete edits (what the editor shows); a "
                                  "crop that is null means the automatic one")


class PhotoOut(BaseModel):
    id: UUID
    label: str
    sort_order: int
    status: str
    edit: PhotoEditState


def _photo(conn, user: CurrentUser, photo_id: UUID) -> dict:
    row = conn.execute("SELECT ph.*, p.operator_id FROM photos ph JOIN properties p ON p.id = ph.property_id "
                       "WHERE ph.id = %s AND ph.purpose = 'listing_photo'", (photo_id,)).fetchone()
    if not row or row["operator_id"] not in user.operator_ids:
        raise ApiError(404, "photo_not_found")
    return row


def _photo_out(conn, photo_id: UUID) -> dict:
    row = conn.execute("SELECT * FROM photos WHERE id = %s", (photo_id,)).fetchone()
    return {"id": row["id"], "label": str(row["label"]), "sort_order": row["sort_order"],
            "status": str(row["status"]),
            "edit": photo_edits.edit_state(row, preview=True, master_present=photo_edits.master_available(row))}


@router.patch("/photos/{photo_id}", response_model=PhotoOut)
def edit_photo(photo_id: UUID, body: PhotoEdit, user: CurrentUser = Depends(require("properties.manage")),
               conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Label and order (0 = cover) take effect at once. Picture edits re-render from the master: a photo waiting for
    review is replaced in place; an approved photo keeps its public copy and the new version goes to review."""
    photo = _photo(conn, user, photo_id)
    fields = body.model_dump(exclude_unset=True, exclude={"edits"})
    if fields:
        sets = ", ".join(f"{k} = %({k})s" for k in fields)
        conn.execute(f"UPDATE photos SET {sets} WHERE id = %(id)s", fields | {"id": photo_id})  # noqa: S608
    if body.edits is not None:
        photo_edits.save_edits(conn, user.id, photo, body.edits)
    return _photo_out(conn, photo_id)


@router.post("/photos/{photo_id}/crop-checked", response_model=PhotoOut)
def confirm_photo_crop(photo_id: UUID, user: CurrentUser = Depends(require("properties.manage")),
                       conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"Looks good": the owner accepts the automatic crop as it is."""
    photo_edits.confirm_crop(conn, user.id, _photo(conn, user, photo_id))
    return _photo_out(conn, photo_id)


class PhotoMaster(BaseModel):
    url: str = Field(
        description="Presigned GET of the private master (WebP, its 4:3 crop at most 2400 px wide), valid 5 minutes"
    )
    width: int
    height: int
    expires_in: int


@router.get("/photos/{photo_id}/master", response_model=PhotoMaster)
def read_photo_master(photo_id: UUID, user: CurrentUser = Depends(require("properties.manage")),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The editor's preview source. Access-checked, audit-logged, short-lived: the master is never public."""
    from app import storage
    photo = _photo(conn, user, photo_id)
    if not photo_edits.master_available(photo):  # no master, or its file is gone
        raise ApiError(409, "photo_not_editable")
    audit(conn, user.id, "photo.master_read", "photo", str(photo_id))
    return {"url": storage.presign_get(photo["master_key"], expires=300), "width": photo["master_width"],
            "height": photo["master_height"], "expires_in": 300}


class Deleted(BaseModel):
    id: UUID
    deleted: bool


@router.delete("/photos/{photo_id}", response_model=Deleted)
def delete_photo(photo_id: UUID, user: CurrentUser = Depends(require("properties.manage")),
                 conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Removes the photo and every file of it: renders, the public copy, the private master and a version waiting
    for review."""
    ph = _photo(conn, user, photo_id)
    conn.execute("DELETE FROM photos WHERE id = %s", (photo_id,))
    photo_edits.delete_photo_files(ph)
    audit(conn, user.id, "photo.delete", "photo", str(photo_id))
    return {"id": photo_id, "deleted": True}


# --- dashboard ---------------------------------------------------------------------------------------

class PendingItem(BaseModel):
    stay_id: UUID
    room_label: str
    bed_label: str
    first_name: str
    pending_rent_paise: int


class WeekItem(BaseModel):
    kind: Literal["move_out", "move_in", "cctv_due", "document_expiring"]
    date: date
    room_label: str | None
    bed_label: str | None
    first_name: str | None
    detail: str | None


class Dashboard(BaseModel):
    property_id: UUID
    total_beds: int
    occupied_beds: int
    available_beds: int
    held_beds: int
    on_notice: int
    repair_beds: int
    pending_rent_paise: int
    rent_due_this_month_paise: int
    residents_with_pending: int
    last_verified_at: datetime | None
    listed: bool
    freshness: Literal["fresh", "remind", "out_of_date", "hidden"] = Field(
        description="fresh; remind: please confirm (VACANCY_REMIND_DAYS); out_of_date: people searching see "
                    "'Availability may be out of date' (VACANCY_FRESH_DAYS); hidden: out of search results "
                    "(VACANCY_HIDE_DAYS, or never confirmed) until beds are confirmed")
    out_of_date_on: datetime | None = Field(
        description="When people searching start to see 'Availability may be out of date'")
    hides_on: datetime | None = Field(
        description="When the listing drops out of search unless availability is confirmed")
    verified: bool
    badge_reasons: list[str] = Field(
        description="Why the Safe Stay badge is not active (the compliance page's reason codes, e.g. "
                    "'cctv:check_overdue', 'police_verification:8_not_verified'); empty when it is active")
    open_requests: int
    top_pending: list[PendingItem]
    this_week: list[WeekItem]


def _freshness(last: datetime | None, now: datetime | None = None) -> dict:
    """Where a listing is on the freshness steps (settings VACANCY_REMIND/FRESH/HIDE_DAYS), the same boundaries
    as search (listings.py) and the reminders (jobs/vacancy_ping.py): a step starts when its full days are up."""
    if last is None:
        return {"last_verified_at": None, "freshness": "hidden", "out_of_date_on": None, "hides_on": None}
    now = now or datetime.now(last.tzinfo)
    out_of_date_on = last + timedelta(days=settings.vacancy_fresh_days)
    hides_on = last + timedelta(days=settings.vacancy_hide_days)
    step = ("hidden" if now >= hides_on else "out_of_date" if now >= out_of_date_on
            else "remind" if now >= last + timedelta(days=settings.vacancy_remind_days) else "fresh")
    return {"last_verified_at": last, "freshness": step, "out_of_date_on": out_of_date_on, "hides_on": hides_on}


def bed_counts(conn: psycopg.Connection, property_ids: list[UUID]) -> dict[str, int]:
    """Beds by status from `bed_availability` (derived from stays and holds, never typed in); total leaves out
    beds under repair."""
    return conn.execute(
        """SELECT count(*) FILTER (WHERE status <> 'repair') AS total,
                  count(*) FILTER (WHERE status IN ('occupied', 'on_notice')) AS occupied,
                  count(*) FILTER (WHERE status = 'available') AS available,
                  count(*) FILTER (WHERE status = 'held') AS held,
                  count(*) FILTER (WHERE status = 'on_notice') AS on_notice,
                  count(*) FILTER (WHERE status = 'repair') AS repair
           FROM bed_availability WHERE property_id = ANY(%s)""", (property_ids,)).fetchone()


def rent_figures(conn: psycopg.Connection, property_ids: list[UUID]) -> dict[str, int]:
    """Pending rent of current residents (stay_balances) and the rent raised this month (ledger_effective)."""
    r = conn.execute(
        """SELECT coalesce(sum(sb.rent_outstanding_paise) FILTER (WHERE sb.rent_outstanding_paise > 0), 0) AS pending,
                  count(*) FILTER (WHERE sb.rent_outstanding_paise > 0) AS people,
                  (SELECT coalesce(sum(e.amount_paise), 0) FROM ledger_effective e JOIN stays s2 ON s2.id = e.stay_id
                   JOIN beds b2 ON b2.id = s2.bed_id JOIN rooms r2 ON r2.id = b2.room_id
                   WHERE r2.property_id = ANY(%(p)s) AND e.entry_type = 'rent_due' AND e.period = %(m)s) AS due
           FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
           JOIN stay_balances sb ON sb.stay_id = s.id
           WHERE r.property_id = ANY(%(p)s) AND s.move_out_date IS NULL""",
        {"p": property_ids, "m": _today().replace(day=1)}).fetchone()
    return {"pending_rent_paise": int(r["pending"]), "residents_with_pending": int(r["people"]),
            "rent_due_this_month_paise": int(r["due"])}


@router.get("/properties/{property_id}/dashboard", response_model=Dashboard)
def dashboard(property_id: UUID, user: CurrentUser = Depends(require("dashboard.read")),
              conn: psycopg.Connection = Depends(get_conn, scope="function")):
    load_property(conn, user, property_id)
    c = bed_counts(conn, [property_id])
    money = rent_figures(conn, [property_id])
    pv = conn.execute("SELECT last_verified_at FROM property_vacancy WHERE property_id = %s",
                      (property_id,)).fetchone()
    badge = conn.execute("SELECT eligible, reasons FROM safe_stay_badge WHERE property_id = %s",
                         (property_id,)).fetchone()
    open_requests = conn.execute(
        """SELECT (SELECT count(*) FROM visits WHERE property_id = %(p)s
                   AND status IN ('requested', 'new_time_proposed'))
                + (SELECT count(*) FROM bookings WHERE property_id = %(p)s AND status = 'requested') AS n""",
        {"p": property_id}).fetchone()["n"]
    top = conn.execute(
        """SELECT s.id AS stay_id, r.label AS room_label, b.label AS bed_label,
                  split_part(res.full_name, ' ', 1) AS first_name, sb.rent_outstanding_paise AS pending_rent_paise
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id JOIN stay_balances sb ON sb.stay_id = s.id
           WHERE r.property_id = %s AND s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0
           ORDER BY sb.rent_outstanding_paise DESC LIMIT 5""", (property_id,)).fetchall()
    week_end = _today() + timedelta(days=7)
    week = [
        {"kind": "move_out", "date": r["d"], "room_label": r["room"], "bed_label": r["bed"],
         "first_name": r["name"], "detail": None}
        for r in conn.execute(
            """SELECT s.expected_move_out_date AS d, r.label AS room, b.label AS bed,
                      split_part(res.full_name, ' ', 1) AS name
               FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
               JOIN rooms r ON r.id = b.room_id
               WHERE r.property_id = %s AND s.move_out_date IS NULL
                 AND s.expected_move_out_date BETWEEN %s AND %s""", (property_id, _today(), week_end))]
    week += [
        {"kind": "move_in", "date": r["move_in_date"], "room_label": r["room"], "bed_label": r["bed"],
         "first_name": r["name"], "detail": None}
        for r in conn.execute(
            """SELECT bk.move_in_date, rm.label AS room, bd.label AS bed, split_part(bk.tenant_name, ' ', 1) AS name
               FROM bookings bk LEFT JOIN beds bd ON bd.id = bk.bed_id LEFT JOIN rooms rm ON rm.id = bd.room_id
               WHERE bk.property_id = %s AND bk.status = 'confirmed' AND bk.move_in_date <= %s""",
            (property_id, week_end))]
    cctv = conn.execute("SELECT max(checked_at) AS last FROM cctv_checks WHERE property_id = %s",
                        (property_id,)).fetchone()["last"]
    if not cctv or cctv < datetime.now(cctv.tzinfo if cctv else None) - timedelta(days=6):
        week.append({"kind": "cctv_due", "date": _today(), "room_label": None, "bed_label": None,
                     "first_name": None, "detail": None})
    for d in conn.execute("""SELECT doc_type::text AS kind, expires_on FROM compliance_status
                             WHERE property_id = %s AND status = 'expiring'""", (property_id,)):
        week.append({"kind": "document_expiring", "date": d["expires_on"], "room_label": None, "bed_label": None,
                     "first_name": None, "detail": d["kind"]})
    last = pv["last_verified_at"] if pv else None
    return _freshness(last) | {
        "property_id": property_id, "total_beds": c["total"], "occupied_beds": c["occupied"],
        "available_beds": c["available"], "held_beds": c["held"], "on_notice": c["on_notice"],
        "repair_beds": c["repair"], "pending_rent_paise": money["pending_rent_paise"],
        "rent_due_this_month_paise": money["rent_due_this_month_paise"],
        "residents_with_pending": money["residents_with_pending"],
        "listed": conn.execute("SELECT listed FROM properties WHERE id = %s", (property_id,)).fetchone()["listed"],
        "verified": bool(badge and badge["eligible"]),
        "badge_reasons": [] if badge and badge["eligible"] else (badge["reasons"] if badge else []),
        "open_requests": open_requests,
        "top_pending": top, "this_week": sorted(week, key=lambda w: w["date"]),
    }


# --- Today: the owner's day on one screen (docs/adr/0032 §5) ------------------------------------------------

class TodayBeds(BaseModel):
    total: int = Field(description="Beds not under repair")
    occupied: int
    available: int
    held: int = Field(description="Held for a booking")
    on_notice: int
    repair: int


class TodayRent(BaseModel):
    pending_rent_paise: int = Field(description="Still to pay, current residents (same figure as Payments)")
    residents_with_pending: int
    rent_due_this_month_paise: int = Field(description="Rent raised this month")


class TodayCashCount(BaseModel):
    counted_on: date
    counted_paise: int
    expected_paise: int
    difference_paise: int = Field(description="Counted minus expected; shown, never corrected")


class TodayMoney(BaseModel):
    """From the money book (`money_book` view, app/book.py): the same figures as Income & expenses."""
    in_paise: int = Field(description="Money in today (IST); deposits not counted")
    out_paise: int = Field(description="Money out today (IST)")
    cash_expected_paise: int = Field(description="Cash in hand the book expects at the end of today")
    last_count: TodayCashCount | None = Field(description="The newest cash count (one property only)")
    bills_to_pay: int = Field(description="Bills due today or earlier and not yet paid or skipped")
    bills_to_pay_paise: int
    bills_overdue: int = Field(description="Of those, due before today")


class TodayClaims(BaseModel):
    waiting: int = Field(description="Expense claims from staff and wardens waiting for the owner")
    waiting_paise: int


class TodayTasks(BaseModel):
    today: int = Field(description="Open, due today")
    overdue: int = Field(description="Open, due before today")
    items: list[TaskOut] = Field(description="Up to 5 open tasks due today or earlier, oldest first")


class TodayComplaint(BaseModel):
    id: UUID
    ref: str
    category: str
    room: str = Field(description="Room number only: no resident personal data")
    status: Literal["open", "assigned", "in_progress", "reopened"]
    open_days: int = Field(description="Whole IST days since it was raised (0 = today)")


class TodayComplaints(BaseModel):
    open: int
    items: list[TodayComplaint] = Field(description="Up to 3 open complaints, oldest first")


NeedsKind = Literal["request", "visit_check", "upi_payment", "upi_refund", "unpaid_rent", "task", "complaint",
                    "confirm_beds"]
NeedsAction = Literal["accept", "confirm_visit", "decline", "visit_happened", "visit_no_show", "received",
                      "not_received", "record_refund", "record_rent", "remind_all", "mark_done", "assign", "open",
                      "confirm_beds"]
NEEDS_PER_KIND = 5


class NeedsItem(BaseModel):
    """One thing that needs the owner now, with what they can do about it. Fields not about this kind are null."""
    kind: NeedsKind
    id: UUID = Field(description="What the actions work on: the visit or booking, the Pay by UPI payment, the stay, "
                                 "the task, the complaint or the property (for links and actions only; never shown)")
    ref: str | None = Field(description="Readable reference shown to people (VS-, BK-, PY-, complaint ref)")
    property_id: UUID
    property_name: str
    request_kind: Literal["visit", "booking"] | None = None
    first_name: str | None = Field(default=None, description="Requests: the tenant's first name; UPI payments: the "
                                                             "payer's; unpaid rent: the resident's. Never a phone "
                                                             "or full name")
    purpose: Literal["booking_amount", "rent", "deposit"] | None = Field(default=None, description="UPI payments")
    says_paid_at: datetime | None = Field(default=None, description="UPI payments: when the tenant tapped I've paid")
    upi_ref: str | None = Field(default=None, description="UPI payments: the UPI reference the tenant gave, to match "
                                                          "in your UPI or bank app")
    room: str | None = Field(default=None, description="Room (and bed) label")
    occupation: str | None = Field(default=None, description="Requests to book: the occupation the tenant shared "
                                                             "with the owner (owners and wardens only; never staff)")
    sharing: int | None = Field(default=None, description="Requests to book: the room type asked for")
    ac: bool | None = None
    attached_bath: bool | None = None
    rent_paise: int | None = Field(default=None, description="Requests to book: rent per bed / month agreed")
    booking_amount_paise: int | None = Field(default=None, description="Requests to book: asked for once accepted")
    slot_at: datetime | None = Field(default=None, description="Visits: the time asked for")
    move_in_date: date | None = None
    deadline: datetime | None = Field(default=None, description="Requests: reply by this time (the countdown); UPI "
                                                                "booking amounts: the bed hold ends")
    amount_paise: int | None = Field(default=None, description="UPI payments: the amount; unpaid rent: still to pay")
    unpaid_since: date | None = Field(default=None, description="Unpaid rent: the oldest month not fully paid")
    days: int | None = Field(default=None, description="Unpaid rent: days since that month began; tasks: days "
                                                       "overdue; complaints: days open (IST); UPI refunds: days due")
    task: TaskOut | None = None
    refund_reason: Literal["booking_cancelled", "no_bed_held"] | None = Field(
        default=None, description="UPI refunds due: the ready reason that fits (the refund sheet starts on it)")
    escalated: bool | None = Field(default=None, description="UPI refunds due: 7 days unrecorded, NivasGo support is "
                                                             "following it up (booking amounts go online only)")
    category: str | None = Field(default=None, description="Complaints: the category")
    complaint_status: Literal["open", "assigned", "in_progress", "reopened"] | None = None
    actions: list[NeedsAction] = Field(description="What the owner can do here, the main one first")


class NeedsYouNow(BaseModel):
    items: list[NeedsItem] = Field(
        description="Ordered by urgency: requests by reply deadline, UPI payments the tenant says are paid (oldest "
                    "first), UPI refunds due (oldest first; owners), unpaid rent (longest unpaid first), overdue "
                    "tasks then tasks due today, open complaints (oldest first), then 'Confirm beds are up to "
                    f"date' until confirmed today (IST). At most {NEEDS_PER_KIND} of each kind")
    more: dict[NeedsKind, int] = Field(description="Of each kind, how many more there are than the items show")
    hold_hours: int = Field(description="Hours a bed stays held after an Accept, waiting for the booking amount")


def needs_you_now(conn: psycopg.Connection, user: CurrentUser, operator_id: UUID, props: list[UUID],
                  today: date) -> dict:
    """The 'Needs you now' list of Today (Srini, owner experience pass 2026-12-07). Each kind only with the
    permission its action needs, so a warden sees what a warden may act on and staff never reach it."""
    def can(p: str) -> bool:
        return user.can(p, operator_id=operator_id)

    items: list[dict] = []
    more: dict[str, int] = {}

    def take(kind: str, rows: list[dict]) -> list[dict]:
        if len(rows) > NEEDS_PER_KIND:
            more[kind] = len(rows) - NEEDS_PER_KIND
        return rows[:NEEDS_PER_KIND]

    if can(perm.BOOKINGS_MANAGE):
        rows = conn.execute(
            """SELECT * FROM (
                 SELECT 'visit' AS request_kind, v.id, v.ref, v.property_id, p.name AS property_name,
                        split_part(u.name, ' ', 1) AS first_name, v.slot_at, NULL::date AS move_in_date, v.respond_by,
                        NULL::text AS occupation, NULL::int AS sharing, NULL::boolean AS ac,
                        NULL::boolean AS attached_bath, NULL::bigint AS rent_paise,
                        NULL::bigint AS booking_amount_paise
                 FROM visits v JOIN properties p ON p.id = v.property_id JOIN users u ON u.id = v.tenant_user_id
                 WHERE v.property_id = ANY(%(p)s) AND v.status = 'requested'
                 UNION ALL
                 SELECT 'booking', b.id, b.ref, b.property_id, p.name, split_part(b.tenant_name, ' ', 1), NULL,
                        b.move_in_date, b.respond_by, nullif(trim(b.occupation), ''), b.sharing, b.ac,
                        b.attached_bath, b.rent_paise, b.booking_amount_paise
                 FROM bookings b JOIN properties p ON p.id = b.property_id
                 WHERE b.property_id = ANY(%(p)s) AND b.status = 'requested') x
               WHERE respond_by > now()
               ORDER BY respond_by, id""", {"p": props}).fetchall()
        shown = take("request", rows)
        for r in shown:
            deadline = r.pop("respond_by")
            items.append({"kind": "request", **r, "deadline": deadline,
                          "actions": ["accept" if r["request_kind"] == "booking" else "confirm_visit", "decline"]})
        # "Did the visit happen?": confirmed visits whose time has passed (the worker expires them after 24 h)
        rows = conn.execute(
            """SELECT v.id, v.ref, v.property_id, p.name AS property_name,
                      split_part(u.name, ' ', 1) AS first_name, v.slot_at
               FROM visits v JOIN properties p ON p.id = v.property_id JOIN users u ON u.id = v.tenant_user_id
               WHERE v.property_id = ANY(%s) AND v.status = 'confirmed' AND v.slot_at <= %s
               ORDER BY v.slot_at, v.id""", (props, clock.now(conn))).fetchall()
        for r in take("visit_check", rows):
            items.append({"kind": "visit_check", "request_kind": "visit", **r,
                          "actions": ["visit_happened", "visit_no_show"]})
        if any(r["occupation"] for r in shown):  # a requester's occupation is their personal data: the read is logged
            audit(conn, user.id, "requests.today", "operator", str(operator_id),
                  {"count": sum(1 for r in shown if r["occupation"])})
    if can(perm.PAYMENTS_RECEIVE):
        rows = conn.execute(
            """SELECT o.id, o.ref, o.property_id, p.name AS property_name, o.purpose::text AS purpose,
                      o.amount_paise, o.tenant_says_paid_at, o.tenant_upi_ref, o.expires_at,
                      b.status::text AS booking_status,
                      nullif(split_part(coalesce(u.name, ''), ' ', 1), '') AS first_name
               FROM payment_orders o JOIN properties p ON p.id = o.property_id
               LEFT JOIN users u ON u.id = o.payer_user_id
               LEFT JOIN bookings b ON b.id = o.booking_id
               WHERE o.property_id = ANY(%s) AND o.payment_method = 'upi_direct' AND o.status = 'pending'
               ORDER BY o.tenant_says_paid_at, o.id""", (props,)).fetchall()
        for r in take("upi_payment", rows):
            items.append({"kind": "upi_payment", "id": r["id"], "ref": r["ref"], "property_id": r["property_id"],
                          "property_name": r["property_name"], "first_name": r["first_name"],
                          "purpose": r["purpose"], "amount_paise": r["amount_paise"],
                          "says_paid_at": r["tenant_says_paid_at"], "upi_ref": r["tenant_upi_ref"],
                          # the hold's end, while the bed is still held for this booking (after it, or once the
                          # booking is cancelled, Received leads to accept again or a refund)
                          "deadline": r["expires_at"] if r["purpose"] == "booking_amount"
                          and r["booking_status"] == "accepted" and r["expires_at"] > datetime.now(UTC) else None,
                          "actions": ["received", "not_received"]})
    if can(perm.LEDGER_REVERSE):  # only an owner records a refund
        now = clock.now(conn)
        rows = conn.execute(upi.REFUND_DUE + " AND o.property_id = ANY(%s) ORDER BY due_since, o.id",
                            (props,)).fetchall()
        for r in take("upi_refund", rows):
            items.append({"kind": "upi_refund", "id": r["id"], "ref": r["ref"], "property_id": r["property_id"],
                          "property_name": r["property"], "first_name": r["first_name"], "purpose": "booking_amount",
                          "amount_paise": r["amount_paise"], "days": upi.days_due(r["due_since"], now),
                          "refund_reason": "booking_cancelled" if r["booking_status"] == "cancelled" else "no_bed_held",
                          "escalated": r["escalated_at"] is not None and r["cleared_at"] is None,
                          "actions": ["record_refund"]})
    if can(perm.LEDGER_READ) and can(perm.RESIDENTS_READ):
        rows = conn.execute(
            """WITH owed AS (
                 SELECT s.id AS stay_id, p.id AS property_id, p.name AS property_name,
                        r.label || b.label AS room, split_part(res.full_name, ' ', 1) AS first_name,
                        sb.rent_outstanding_paise AS amount
                 FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
                 JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
                 JOIN stay_balances sb ON sb.stay_id = s.id
                 WHERE p.id = ANY(%(p)s) AND s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0),
               dues AS (
                 SELECT e.stay_id, e.period,
                        sum(e.amount_paise) OVER (PARTITION BY e.stay_id ORDER BY e.period DESC) AS from_here
                 FROM ledger_effective e JOIN owed o ON o.stay_id = e.stay_id
                 WHERE e.entry_type IN ('rent_due', 'electricity_due'))
               SELECT o.*, coalesce(max(d.period) FILTER (WHERE d.from_here >= o.amount), min(d.period),
                                    %(t)s::date) AS since
               FROM owed o LEFT JOIN dues d ON d.stay_id = o.stay_id
               GROUP BY o.stay_id, o.property_id, o.property_name, o.room, o.first_name, o.amount
               ORDER BY since, o.amount DESC, o.stay_id""", {"p": props, "t": today}).fetchall()
        actions = ["record_rent", "remind_all"] if can(perm.LEDGER_WRITE) else []
        for r in take("unpaid_rent", rows):
            items.append({"kind": "unpaid_rent", "id": r["stay_id"], "ref": None, "property_id": r["property_id"],
                          "property_name": r["property_name"], "first_name": r["first_name"], "room": r["room"],
                          "amount_paise": int(r["amount"]), "unpaid_since": r["since"],
                          "days": (today - r["since"]).days, "actions": actions})
    if can(perm.TASKS_MANAGE):
        rows = conn.execute(
            f"""{task_routes.TASKS_SELECT} WHERE t.property_id = ANY(%s) AND t.status = 'open' AND t.due_on <= %s
                ORDER BY t.due_on, t.id""", (props, today)).fetchall()  # noqa: S608 (a fixed fragment)
        for r in take("task", rows):
            task = task_routes.task_out(r, user, today)
            items.append({"kind": "task", "id": task["id"], "ref": None, "property_id": task["property_id"],
                          "property_name": task["property_name"], "task": task, "days": (today - r["due_on"]).days,
                          "actions": ["mark_done"]})
    if can(perm.COMPLAINTS_MANAGE) and can(perm.RESIDENTS_READ):
        rows = conn.execute(
            """SELECT c.id, c.ref, c.category, c.status, r.label AS room, p.id AS property_id,
                      p.name AS property_name,
                      (now() AT TIME ZONE 'Asia/Kolkata')::date
                        - (c.created_at AT TIME ZONE 'Asia/Kolkata')::date AS open_days
               FROM complaints c JOIN stays s ON s.id = c.stay_id JOIN beds b ON b.id = s.bed_id
               JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = c.property_id
               WHERE c.property_id = ANY(%s) AND c.status IN ('open', 'assigned', 'in_progress', 'reopened')
               ORDER BY c.created_at, c.id""", (props,)).fetchall()
        for r in take("complaint", rows):
            items.append({"kind": "complaint", "id": r["id"], "ref": r["ref"], "property_id": r["property_id"],
                          "property_name": r["property_name"], "room": r["room"], "category": r["category"],
                          "complaint_status": r["status"], "days": r["open_days"],
                          "actions": ["assign" if r["status"] in ("open", "reopened") else "open"]})
    if can(perm.PROPERTIES_MANAGE):
        rows = conn.execute(
            """SELECT p.id, p.name FROM properties p
               WHERE p.id = ANY(%s) AND NOT EXISTS (
                 SELECT 1 FROM vacancy_confirmations v WHERE v.property_id = p.id
                 AND (v.confirmed_at AT TIME ZONE 'Asia/Kolkata')::date >= %s)
               ORDER BY p.name, p.id""", (props, today)).fetchall()  # an explicit check today, not a move-in
        for r in take("confirm_beds", rows):
            items.append({"kind": "confirm_beds", "id": r["id"], "ref": None, "property_id": r["id"],
                          "property_name": r["name"], "actions": ["confirm_beds"]})
    return {"items": items, "more": more, "hold_hours": rq.booking_hold_hours(conn, user.operator_id)}


class OwnerToday(BaseModel):
    """Each part is present only when the caller's permissions allow it (null otherwise, never 0): money needs
    `book.read`, rent `ledger.read`, expense claims `expenses.approve`. No profit figures here."""
    property_id: UUID | None = Field(description="The property, or null for every property of the operator")
    today: date = Field(description="The IST day")
    needs_you_now: NeedsYouNow = Field(
        description="First on Today: what needs the owner now, each with its action; only kinds the caller may act on")
    beds: TodayBeds
    rent: TodayRent | None
    money: TodayMoney | None
    claims: TodayClaims | None
    tasks: TodayTasks | None = Field(description="Tasks of the team (`tasks.read`), the same as the Tasks page")
    complaints: TodayComplaints | None = Field(
        default=None, description="Open complaints (`complaints.manage`, owners and wardens), room only")
    photos_to_check: int | None = Field(
        default=None, description="Listing photos with an automatic 4:3 crop the owner has not checked yet "
        "(`properties.manage`): Today shows \"We fitted your photos\" with Check crops while this is above 0")


@router.get("/owner/today", response_model=OwnerToday)
def owner_today(property_id: UUID | None = None, user: CurrentUser = Depends(require("dashboard.read")),
                conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The day for an owner or warden: beds, pending rent, money in and out today, cash in hand, bills to pay
    and expense claims waiting. One property (404 for another operator's) or all of the active operator's."""
    if property_id is not None:
        operator_id = load_property(conn, user, property_id)["operator_id"]
        props = [property_id]
    else:
        operator_id = active_operator(user)
        props = [r["id"] for r in conn.execute("SELECT id FROM properties WHERE operator_id = %s",
                                               (operator_id,)).fetchall()]
    today = book.today_ist()
    c = bed_counts(conn, props)
    out: dict = {"property_id": property_id, "today": today, "rent": None, "money": None, "claims": None,
                 "needs_you_now": needs_you_now(conn, user, operator_id, props, today),
                 "tasks": None, "complaints": None,
                 "beds": {k: int(c[k]) for k in ("total", "occupied", "available", "held", "on_notice", "repair")}}
    if user.can(perm.LEDGER_READ, operator_id=operator_id):
        out["rent"] = rent_figures(conn, props)
    if user.can(perm.BOOK_READ, operator_id=operator_id):
        totals = book.totals(conn, props, today, today)
        last = None
        if property_id is not None:
            last = conn.execute(
                f"""SELECT x.*, x.counted_paise - x.expected_paise AS difference_paise
                    FROM (SELECT {book.COUNT_COLUMNS} FROM cash_counts c WHERE c.property_id = %s
                          ORDER BY c.created_at DESC LIMIT 1) x""",
                (property_id,)).fetchone()
        bills = conn.execute(
            """SELECT count(*)::int AS n, coalesce(sum(amount_paise), 0)::bigint AS total,
                      count(*) FILTER (WHERE due_on < %(d)s)::int AS overdue
               FROM book_bills WHERE property_id = ANY(%(p)s) AND status = 'due' AND due_on <= %(d)s""",
            {"p": props, "d": today}).fetchone()
        out["money"] = {"in_paise": totals["in_paise"], "out_paise": totals["out_paise"],
                        "cash_expected_paise": book.balance_at(conn, props, "cash", today),
                        "last_count": last, "bills_to_pay": bills["n"], "bills_to_pay_paise": int(bills["total"]),
                        "bills_overdue": bills["overdue"]}
    if user.can(perm.EXPENSES_APPROVE, operator_id=operator_id):
        cl = conn.execute(
            """SELECT count(*)::int AS n, coalesce(sum(amount_paise), 0)::bigint AS total FROM expense_claims
               WHERE operator_id = %s AND property_id = ANY(%s) AND status = 'submitted'""",
            (operator_id, props)).fetchone()
        out["claims"] = {"waiting": cl["n"], "waiting_paise": int(cl["total"])}
    if user.can(perm.TASKS_MANAGE, operator_id=operator_id):  # Today is for owners and wardens: every task
        rows = conn.execute(
            f"""{task_routes.TASKS_SELECT} WHERE t.property_id = ANY(%s) AND t.status = 'open' AND t.due_on <= %s
                ORDER BY t.due_on, t.id""", (props, today)).fetchall()  # noqa: S608 (a fixed fragment)
        out["tasks"] = {"today": sum(r["due_on"] == today for r in rows),
                        "overdue": sum(r["due_on"] < today for r in rows),
                        "items": [task_routes.task_out(r, user, today) for r in rows[:5]]}
    if user.can(perm.COMPLAINTS_MANAGE, operator_id=operator_id) and user.can(perm.RESIDENTS_READ,
                                                                             operator_id=operator_id):
        rows = conn.execute(
            """SELECT c.id, c.ref, c.category, c.status, r.label AS room,
                      (now() AT TIME ZONE 'Asia/Kolkata')::date
                        - (c.created_at AT TIME ZONE 'Asia/Kolkata')::date AS open_days
               FROM complaints c JOIN stays s ON s.id = c.stay_id JOIN beds b ON b.id = s.bed_id
               JOIN rooms r ON r.id = b.room_id
               WHERE c.property_id = ANY(%s) AND c.status IN ('open', 'assigned', 'in_progress', 'reopened')
               ORDER BY c.created_at, c.id""", (props,)).fetchall()
        out["complaints"] = {"open": len(rows), "items": rows[:3]}
    if user.can(perm.PROPERTIES_MANAGE, operator_id=operator_id):
        out["photos_to_check"] = conn.execute(
            """SELECT count(*)::int AS n FROM photos
               WHERE property_id = ANY(%s) AND purpose = 'listing_photo' AND status <> 'rejected'
                 AND master_key IS NOT NULL AND NOT crop_checked""", (props,)).fetchone()["n"]
    return out


# --- transit points: measured by the database, confirmed or hidden by the owner (migration 035) --------------

class OwnerTransitPoint(BaseModel):
    landmark_id: UUID
    name: str
    name_te: str | None
    mode: Literal["metro", "railway", "bus"]
    distance_m: int = Field(description="From the public (fuzzed) location, rounded to 100 m")
    status: Literal["unreviewed", "confirmed", "hidden"] = Field(
        description="hidden: never shown to people searching")


class TransitReview(BaseModel):
    status: Literal["confirmed", "hidden"]


_TRANSIT = """SELECT t.landmark_id, lm.name, lm.name_te, lm.transit_mode AS mode, t.distance_m,
                     coalesce(r.status, 'unreviewed') AS status
              FROM property_transit t JOIN landmarks lm ON lm.id = t.landmark_id
              LEFT JOIN property_transit_reviews r ON r.property_id = t.property_id AND r.landmark_id = t.landmark_id
              WHERE t.property_id = %s"""


@router.get("/properties/{property_id}/transit", response_model=list[OwnerTransitPoint])
def list_transit_points(property_id: UUID, user: CurrentUser = Depends(require(perm.PROPERTIES_MANAGE)),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The nearest transit points the database measured from the location (up to 2, within 3 km), with the
    owner's decision on each. They change only when the pin or a station moves."""
    load_property(conn, user, property_id)
    return conn.execute(_TRANSIT + " ORDER BY t.rank", (property_id,)).fetchall()


@router.put("/properties/{property_id}/transit/{landmark_id}", response_model=OwnerTransitPoint)
def review_transit_point(property_id: UUID, landmark_id: UUID, body: TransitReview,
                         user: CurrentUser = Depends(require(perm.PROPERTIES_MANAGE)),
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Confirm a measured transit point, or hide it from the listing (and show it again by confirming it).
    Points cannot be added or moved by hand."""
    load_property(conn, user, property_id)
    if not conn.execute("SELECT 1 FROM property_transit WHERE property_id = %s AND landmark_id = %s",
                        (property_id, landmark_id)).fetchone():
        raise ApiError(404, "transit_point_not_found")
    conn.execute(
        """INSERT INTO property_transit_reviews (property_id, landmark_id, status, decided_by)
           VALUES (%s, %s, %s, %s)
           ON CONFLICT (property_id, landmark_id) DO UPDATE
               SET status = EXCLUDED.status, decided_by = EXCLUDED.decided_by, decided_at = now()""",
        (property_id, landmark_id, body.status, user.id))
    audit(conn, user.id, "property.transit_review", "property", str(property_id),
          {"landmark_id": str(landmark_id), "status": body.status})
    return conn.execute(_TRANSIT + " AND t.landmark_id = %s", (property_id, landmark_id)).fetchone()


# --- waitlist counts: how many people wait for each room type (a count only, never who) -----------------------

class WaitlistCount(BaseModel):
    sharing: int
    ac: bool
    attached_bath: bool
    waiting: int = Field(description="People waiting for a bed of this room type (active requests only)")


@router.get("/properties/{property_id}/waitlist", response_model=list[WaitlistCount])
def property_waitlist(property_id: UUID, user: CurrentUser = Depends(require(perm.PROPERTIES_MANAGE)),
                      conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Counts per room type of the 'Notify me' requests that are still active. No names, phones or ids: who
    is waiting stays with the person until they request to book."""
    load_property(conn, user, property_id)
    return conn.execute(
        f"""SELECT w.sharing, w.ac, w.attached_bath, count(*)::int AS waiting
            FROM room_waitlist w WHERE w.property_id = %s AND {waitlist.ACTIVE}
            GROUP BY w.sharing, w.ac, w.attached_bath
            ORDER BY w.sharing, w.ac, w.attached_bath""", (property_id,)).fetchall()  # noqa: S608


# --- reports -----------------------------------------------------------------------------------------

class MonthReport(BaseModel):
    month: date
    occupancy_percent: int
    rent_billed_paise: int
    rent_collected_paise: int
    move_ins: int
    move_outs: int


class Funnel(BaseModel):
    visits_requested: int
    visits_confirmed: int
    bookings_requested: int
    bookings_accepted: int
    bookings_confirmed: int
    moved_in: int


class Reports(BaseModel):
    property_id: UUID
    months: list[MonthReport]
    funnel_30_days: Funnel


@router.get("/properties/{property_id}/reports", response_model=Reports)
def reports(property_id: UUID, months: int = Query(default=6, ge=1, le=24),
            user: CurrentUser = Depends(require("reports.read")),
            conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Occupancy (bed-nights), rent billed vs collected, move-ins/outs per month; request funnel."""
    load_property(conn, user, property_id)
    rows = conn.execute(
        """WITH m AS (
             SELECT generate_series(date_trunc('month', %(today)s::date) - make_interval(months => %(n)s - 1),
                                    date_trunc('month', %(today)s::date), interval '1 month')::date AS month),
           bed_count AS (SELECT count(*) AS n FROM beds b JOIN rooms r ON r.id = b.room_id
                         WHERE r.property_id = %(p)s AND b.active),
           st AS (SELECT s.* FROM stays s JOIN beds b ON b.id = s.bed_id JOIN rooms r ON r.id = b.room_id
                  WHERE r.property_id = %(p)s)
           SELECT m.month,
                  (SELECT coalesce(sum(greatest(0, least(coalesce(st.move_out_date, %(today)s::date + 1),
                                                         (m.month + interval '1 month')::date, %(today)s::date + 1)
                                                   - greatest(st.move_in_date, m.month))), 0)
                   FROM st) AS bed_nights,
                  (least((m.month + interval '1 month')::date, %(today)s::date + 1) - m.month)
                    * (SELECT n FROM bed_count) AS capacity,
                  -- ledger_effective: reversed entries (a payment entered twice, a charge undone) don't count.
                  (SELECT coalesce(sum(e.amount_paise), 0) FROM ledger_effective e JOIN st ON st.id = e.stay_id
                   WHERE e.entry_type IN ('rent_due', 'electricity_due') AND e.period = m.month) AS billed,
                  (SELECT coalesce(sum(e.amount_paise), 0) FROM ledger_effective e JOIN st ON st.id = e.stay_id
                   WHERE e.entry_type = 'payment'
                     AND date_trunc('month', e.created_at AT TIME ZONE 'Asia/Kolkata')::date = m.month) AS collected,
                  (SELECT count(*) FROM st WHERE date_trunc('month', st.move_in_date)::date = m.month) AS ins,
                  (SELECT count(*) FROM st WHERE date_trunc('month', st.move_out_date)::date = m.month) AS outs
           FROM m ORDER BY m.month""",
        {"p": property_id, "n": months, "today": _today()}).fetchall()
    since = now_ist() - timedelta(days=30)
    f = conn.execute(
        """SELECT (SELECT count(*) FROM visits WHERE property_id = %(p)s AND created_at >= %(s)s) AS vr,
                  (SELECT count(*) FROM visits WHERE property_id = %(p)s AND created_at >= %(s)s
                     AND status IN ('confirmed', 'completed')) AS vc,
                  (SELECT count(*) FROM bookings WHERE property_id = %(p)s AND created_at >= %(s)s) AS br,
                  (SELECT count(*) FROM bookings WHERE property_id = %(p)s AND created_at >= %(s)s
                     AND accepted_at IS NOT NULL) AS ba,
                  (SELECT count(*) FROM bookings WHERE property_id = %(p)s AND created_at >= %(s)s
                     AND confirmed_at IS NOT NULL) AS bc,
                  (SELECT count(*) FROM bookings WHERE property_id = %(p)s AND created_at >= %(s)s
                     AND status IN ('moved_in', 'moved_out')) AS mi""", {"p": property_id, "s": since}).fetchone()
    return {
        "property_id": property_id,
        "months": [{"month": r["month"], "occupancy_percent": round(100 * r["bed_nights"] / r["capacity"])
                    if r["capacity"] else 0, "rent_billed_paise": int(r["billed"]),
                    "rent_collected_paise": int(r["collected"]), "move_ins": r["ins"], "move_outs": r["outs"]}
                   for r in rows],
        "funnel_30_days": {"visits_requested": f["vr"], "visits_confirmed": f["vc"], "bookings_requested": f["br"],
                           "bookings_accepted": f["ba"], "bookings_confirmed": f["bc"], "moved_in": f["mi"]},
    }


# --- exports -----------------------------------------------------------------------------------------

_POLICE = {"verified": "POLICE_VERIFIED", "submitted": "POLICE_SUBMITTED", "not_started": "POLICE_NOT_STARTED",
           "rejected": "POLICE_REJECTED"}


def _register_rows(conn, property_id: UUID) -> list[dict]:
    return conn.execute(
        """SELECT r.label AS room, b.label AS bed, res.full_name, res.phone, res.gender, res.id_type::text AS id_type,
                  res.id_masked, res.permanent_address, res.occupation, res.employer_or_institute,
                  res.emergency_contact_name, res.emergency_contact_phone, s.move_in_date,
                  res.police_verification::text AS police
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id
           WHERE r.property_id = %s AND s.move_out_date IS NULL ORDER BY r.label, b.label""",
        (property_id,)).fetchall()


def _pdf_response(data: bytes, filename: str) -> Response:
    return Response(data, media_type="application/pdf",
                    headers={"Content-Disposition": f'attachment; filename="{filename}"',
                             "Cache-Control": "no-store"})


@router.get("/properties/{property_id}/exports/resident-register.pdf", response_class=Response,
            responses={200: {"description": "PDF (police register layout)",
                             "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}})
def resident_register_pdf(property_id: UUID, language: Language = "en",
                          user: CurrentUser = Depends(require("residents.read")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Current residents, police-register layout, English or Telugu labels. Audited."""
    p = load_property(conn, user, property_id)
    rows = _register_rows(conn, property_id)
    lang = language
    cols = [(label(k, lang), False) for k in ("COL_ROOM_BED", "COL_NAME", "COL_PHONE", "COL_GENDER", "COL_ID",
                                               "COL_ADDRESS", "COL_WORK", "COL_EMERGENCY", "COL_MOVE_IN",
                                               "COL_POLICE")]
    data = pdf.table_pdf(
        title=f"{label('REGISTER_TITLE', lang)} · {p['name']}", subtitle=p["address"], language=lang, columns=cols,
        rows=[[f"{r['room']} {r['bed']}", r["full_name"], r["phone"], r["gender"], f"{r['id_type']} {r['id_masked']}",
               r["permanent_address"], " · ".join(x for x in (r["occupation"], r["employer_or_institute"]) if x),
               f"{r['emergency_contact_name']} {r['emergency_contact_phone']}",
               datefmt.full_day(r["move_in_date"], lang),
               label(_POLICE.get(r["police"], "POLICE_NOT_STARTED"), lang)] for r in rows],
        footer=pdf.generated_line(lang, user.name or user.phone))
    audit(conn, user.id, "export.resident_register", "property", str(property_id),
          {"rows": len(rows), "format": "pdf"})
    return _pdf_response(data, f"resident-register-{_today()}.pdf")


def _rent_roll(conn, property_id: UUID) -> list[dict]:
    return conn.execute(
        """SELECT r.label AS room, b.label AS bed, res.full_name, s.rent_paise,
                  coalesce(sb.rent_outstanding_paise, 0)::bigint AS pending, coalesce(sb.deposit_held_paise, 0)::bigint
                  AS deposit, s.move_in_date
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id LEFT JOIN stay_balances sb ON sb.stay_id = s.id
           WHERE r.property_id = %s AND s.move_out_date IS NULL ORDER BY r.label, b.label""",
        (property_id,)).fetchall()


@router.get("/properties/{property_id}/exports/rent-roll.csv", response_class=Response,
            responses={200: {"description": "CSV", "content": {"text/csv": {"schema": {"type": "string"}}}}})
def rent_roll_csv(property_id: UUID, user: CurrentUser = Depends(require("reports.read")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Current residents with rent, pending rent and deposit held (amounts in rupees). Audited."""
    load_property(conn, user, property_id)
    rows = _rent_roll(conn, property_id)
    out = io.StringIO()
    w = csv.writer(out)
    w.writerow(["room", "bed", "resident", "rent_inr", "pending_rent_inr", "deposit_held_inr", "move_in_date"])
    for r in rows:
        w.writerow([r["room"], r["bed"], r["full_name"], r["rent_paise"] / 100, r["pending"] / 100,
                    r["deposit"] / 100, r["move_in_date"].isoformat()])
    audit(conn, user.id, "export.rent_roll", "property", str(property_id), {"rows": len(rows), "format": "csv"})
    return Response("﻿" + out.getvalue(), media_type="text/csv; charset=utf-8",
                    headers={"Content-Disposition": f'attachment; filename="rent-roll-{_today()}.csv"',
                             "Cache-Control": "no-store"})


@router.get("/properties/{property_id}/exports/rent-roll.pdf", response_class=Response,
            responses={200: {"description": "PDF",
                             "content": {"application/pdf": {"schema": {"type": "string", "format": "binary"}}}}})
def rent_roll_pdf(property_id: UUID, language: Language = "en",
                  user: CurrentUser = Depends(require("reports.read")),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    p = load_property(conn, user, property_id)
    rows = _rent_roll(conn, property_id)
    lang = language
    cols = [(label("COL_ROOM_BED", lang), False), (label("COL_NAME", lang), False), (label("COL_RENT", lang), True),
            (label("COL_PENDING", lang), True), (label("COL_DEPOSIT", lang), True), (label("COL_MOVE_IN", lang), False)]
    data = pdf.table_pdf(
        title=f"{label('RENT_ROLL_TITLE', lang)} · {p['name']}", subtitle=datefmt.full_day(_today(), lang),
        language=lang, columns=cols,
        rows=[[f"{r['room']} {r['bed']}", r["full_name"], fmt_paise(r["rent_paise"]), fmt_paise(r["pending"]),
               fmt_paise(r["deposit"]), datefmt.full_day(r["move_in_date"], lang)] for r in rows],
        total=[label("TOTAL", lang), "", fmt_paise(sum(r["rent_paise"] for r in rows)),
               fmt_paise(sum(r["pending"] for r in rows)), fmt_paise(sum(r["deposit"] for r in rows)), ""],
        footer=pdf.generated_line(lang, user.name or user.phone))
    audit(conn, user.id, "export.rent_roll", "property", str(property_id), {"rows": len(rows), "format": "pdf"})
    return _pdf_response(data, f"rent-roll-{_today()}.pdf")


# --- pending rent reminders ------------------------------------------------------------------------

class RemindIn(BaseModel):
    property_id: UUID


class Reminded(BaseModel):
    sent: int
    with_pay_link: bool = Field(description="Each reminder carried a pay link (online payment is set up)")


@router.post("/pending-rent/remind", response_model=Reminded)
def remind_pending_rent(body: RemindIn, user: CurrentUser = Depends(require("ledger.write")),
                        conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A polite reminder to every resident with pending rent (at most once a day per PG). With online
    payment set up, each reminder carries a pay link for exactly the pending amount."""
    p = load_property(conn, user, body.property_id)
    ratelimit.hit(conn, "rent_reminder", str(p["id"]), (1, 20 * 3600))
    rows = conn.execute(
        """SELECT s.id AS stay_id, res.phone, split_part(res.full_name, ' ', 1) AS name,
                  sb.rent_outstanding_paise AS pending, res.language
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id JOIN stay_balances sb ON sb.stay_id = s.id
           WHERE r.property_id = %s AND s.move_out_date IS NULL AND sb.rent_outstanding_paise > 0""",
        (p["id"],)).fetchall()
    online = payments.online_status(conn, p["operator_id"])["available"]
    day = _today().isoformat()
    for r in rows:
        variables = {"name": r["name"], "property": p["name"], "amount": fmt_paise(int(r["pending"]))}
        event = "rent.reminder"
        if online and r["pending"] >= 100:
            _, variables["link"] = payments.create_link(conn, stay_id=r["stay_id"], purpose="rent",
                                                        amount_paise=int(r["pending"]), actor_id=user.id)
            event = "rent.payment_link"
        notify(conn, event_key=event, channels=["sms_dlt", "whatsapp"], language=r["language"],
               variables=variables, to_phone=r["phone"], dedupe_key=f"rent-reminder:{p['id']}:{r['phone']}:{day}")
    audit(conn, user.id, "pending_rent.remind", "property", str(p["id"]), {"count": len(rows), "links": online})
    return {"sent": len(rows), "with_pay_link": online}


class RentReminder(BaseModel):
    """What one "Remind" needs (Srini, owner walk fixes 2026-12-07). The owner's own WhatsApp sends it: the apps
    compose the text from @nivasgo/i18n and open wa.me on the owner's phone or browser. NivasGo sends nothing
    here and never stores or logs the text."""
    phone: str = Field(description="The resident's mobile (E.164), for wa.me. Owners and wardens only")
    first_name: str
    language: Language = Field(description="The resident's message language (chosen at move-in)")
    property_name: str
    amount_paise: int = Field(description="Pending rent")
    month: str = Field(description="This month in IST (YYYY-MM): the text says pending rent up to this month")
    pay_url: str | None = Field(
        description="The resident's pay link for exactly the pending rent (/pay/<token>, no id or reference in "
                    "it), only while online payment is on for this operator; earlier rent links are replaced")
    pending: PendingParts = Field(description="amount_paise split into rent and electricity (units x rate)")


@router.post("/stays/{stay_id}/rent-reminder", response_model=RentReminder)
def prepare_rent_reminder(stay_id: UUID, user: CurrentUser = Depends(require("ledger.write")),
                          conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """A WhatsApp reminder for one resident with pending rent, to send from the owner's own WhatsApp: their
    mobile, first name, language, the amount and, with online payment on, a pay link. Audit-logged (no text)."""
    stay = load_stay(conn, user, stay_id)
    if not user.can(perm.RESIDENTS_READ, operator_id=stay["operator_id"]):
        raise ApiError(403, "forbidden")
    if stay["move_out_date"] is not None:
        raise ApiError(409, "stay_closed")
    info = conn.execute(
        """SELECT res.phone, split_part(res.full_name, ' ', 1) AS first_name, res.language, p.name AS property,
                  coalesce(sb.rent_outstanding_paise, 0)::bigint AS pending
           FROM stays s JOIN residents res ON res.id = s.resident_id JOIN beds b ON b.id = s.bed_id
           JOIN rooms r ON r.id = b.room_id JOIN properties p ON p.id = r.property_id
           LEFT JOIN stay_balances sb ON sb.stay_id = s.id WHERE s.id = %s""", (stay_id,)).fetchone()
    pending = int(info["pending"])
    if pending <= 0:
        raise ApiError(409, "nothing_to_pay")
    pay_url = None
    online = flags.enabled(conn, "payments.online") and (
        payments.online_status(conn, stay["operator_id"])["available"])
    if pending >= 100 and online:
        _, pay_url = payments.create_link(conn, stay_id=stay_id, purpose="rent", amount_paise=pending,
                                          actor_id=user.id)
    audit(conn, user.id, "rent_reminder.prepare", "stay", str(stay_id),
          {"amount_paise": pending, "pay_link": pay_url is not None})
    return {"phone": info["phone"], "first_name": info["first_name"], "language": info["language"],
            "property_name": info["property"], "amount_paise": pending, "month": _today().strftime("%Y-%m"),
            "pay_url": pay_url, "pending": electricity.pending_parts(conn, stay_id)}


# --- onboarding ----------------------------------------------------------------------------------------

class OnboardingProperty(BaseModel):
    name: str = Field(min_length=3, max_length=80)
    gender_policy: Literal["boys", "girls", "coed"]
    kind: PropertyKind = "pg"
    address: str = Field(min_length=5, max_length=300)
    city_slug: str = Field(pattern=r"^[a-z0-9-]{2,40}$")
    locality_slug: str = Field(pattern=r"^[a-z0-9-]{2,60}$")
    food_included: bool = True


class OnboardingIn(BaseModel):
    business_name: str | None = Field(default=None, min_length=3, max_length=80,
                                      description="Defaults to the \"Property name or legal name\" given at sign-up")
    your_name: str = Field(min_length=2, max_length=80)
    email: str | None = Field(default=None, max_length=120, pattern=r"^[^@\s]+@[^@\s]+\.[^@\s]+$")
    language: Language = "te"
    property: OnboardingProperty
    accept_owner_terms: bool


class OnboardingOut(BaseModel):
    operator_id: UUID
    property_id: UUID
    next: Literal["rooms"]


@router.post("/onboarding", status_code=201, response_model=OnboardingOut)
def onboard_owner(body: OnboardingIn, request: Request, user: CurrentUser = Depends(require_authenticated),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """"List your property": creates the business (operator), makes you its owner and adds the first property,
    hidden from search until it has rooms and an approved photo. Platform staff verify documents
    before the "Verified" badge appears."""
    if not body.accept_owner_terms:
        raise ApiError(422, "terms_not_accepted")
    if user.holds(perm.PROPERTIES_CREATE):
        raise ApiError(409, "conflict", "You already run a PG on NivasGo; add another from the console")
    ratelimit.hit(conn, "onboarding", str(user.id), (3, 24 * 3600))
    business_name = body.business_name or conn.execute("SELECT signup_business_name FROM users WHERE id = %s",
                                                       (user.id,)).fetchone()["signup_business_name"]
    if not business_name:
        raise ApiError(422, "validation_failed", "Give your property name or legal name")
    loc = conn.execute("SELECT id FROM localities WHERE city_slug = %s AND slug = %s",
                       (body.property.city_slug, body.property.locality_slug)).fetchone()
    if not loc:
        raise ApiError(404, "locality_not_found")
    op = conn.execute("INSERT INTO operators (name, phone, language, created_by, email) VALUES (%s, %s, %s, %s, %s) "
                      "RETURNING id", (business_name, user.phone, body.language, user.id, body.email)).fetchone()
    conn.execute("UPDATE users SET name = coalesce(name, %s) WHERE id = %s", (body.your_name, user.id))
    grant = conn.execute("INSERT INTO role_grants (user_id, role, operator_id, granted_by) "
                         "VALUES (%s, 'owner', %s, %s) "
                         "RETURNING id", (user.id, op["id"], user.id)).fetchone()
    audit(conn, user.id, "role_grant.create", "role_grant", str(grant["id"]),
          {"role": "owner", "operator_id": str(op["id"]), "via": "onboarding"})
    pr = body.property
    prop = conn.execute(
        """INSERT INTO properties (operator_id, name, gender_policy, kind, address, locality_id, food_included, listed,
                                   manager_display_name)
           VALUES (%s, %s, %s, %s, %s, %s, %s, false, %s) RETURNING id""",
        (op["id"], pr.name, pr.gender_policy, pr.kind, pr.address, loc["id"], pr.food_included,
         body.your_name.split(" ")[0][:40] if len(body.your_name.split(" ")[0]) >= 2 else None)).fetchone()
    audit(conn, user.id, "property.create", "property", str(prop["id"]), {"via": "onboarding"})
    # The listing goes live only once an owner's email is verified. An account from the email sign-up already has
    # its email (its login, never changed here); an older account without one gets the code + link now, unless
    # another account holds that address (one account per email).
    email = body.email.strip().lower() if body.email else None
    current = conn.execute("SELECT email FROM users WHERE id = %s", (user.id,)).fetchone()["email"]
    if email and current is None and not conn.execute("SELECT 1 FROM users WHERE email = %s", (email,)).fetchone():
        accounts.offer_email(conn, user.id, body.email, client_ip(request), first_only=True)
    return {"operator_id": op["id"], "property_id": prop["id"], "next": "rooms"}
