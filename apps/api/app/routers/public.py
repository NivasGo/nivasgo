"""Public, unauthenticated search. Contains no personal data, ever: no residents, no street address,
no coordinates. Only listed properties with FRESH availability (verified within N days) and at
least one available bed."""
from datetime import datetime
from typing import Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app.config import settings
from app.db import get_conn
from app.pagination import Page, PageParams, decode_cursor, make_page, page_params
from app.uploads import public_photo_url

router = APIRouter(prefix="/public", tags=["public"])


class RoomOption(BaseModel):
    sharing: int
    ac: bool
    attached_bath: bool
    rent_paise: int


class Listing(BaseModel):
    id: UUID
    name: str
    gender_policy: Literal["boys", "girls", "coed"]
    locality: str
    city: str
    food_included: bool
    available_beds: int
    rent_from_paise: int
    options: list[RoomOption]
    last_verified_at: datetime
    safe_stay_badge: bool
    cover_photo_url: str | None = Field(description="Approved photo on the CDN; null if none")


class ListingPage(Page[Listing]):
    pass


@router.get("/listings", response_model=ListingPage)
def search_listings(
    city: str = Query(...),
    locality: str | None = None,
    gender: Literal["boys", "girls", "coed"] | None = None,
    max_rent_paise: int | None = Query(default=None, gt=0),
    sharing: int | None = Query(default=None, ge=1, le=8),
    page: PageParams = Depends(page_params),
    conn: psycopg.Connection = Depends(get_conn, scope="function"),
):
    """Verified listings first, then most recently confirmed. Cursor-paginated."""
    after = decode_cursor(page.cursor, scope="listings")
    rows = conn.execute(
        """
        WITH available_rooms AS (
            SELECT bs.property_id,
                   jsonb_agg(DISTINCT jsonb_build_object(
                       'sharing', bs.sharing, 'ac', bs.ac, 'attached_bath', bs.attached_bath,
                       'rent_paise', bs.monthly_rent_paise)) AS options,
                   count(*) AS available_beds,
                   min(bs.monthly_rent_paise) AS rent_from_paise
            FROM bed_status bs
            WHERE bs.status = 'vacant'
              AND (%(max_rent)s::bigint IS NULL OR bs.monthly_rent_paise <= %(max_rent)s)
              AND (%(sharing)s::int IS NULL OR bs.sharing = %(sharing)s)
            GROUP BY bs.property_id
        ), listed AS (
            SELECT p.id, p.name, p.gender_policy::text AS gender_policy, p.locality, p.city,
                   p.food_included, fr.available_beds, fr.rent_from_paise, fr.options,
                   pv.last_verified_at, coalesce(b.eligible, false) AS safe_stay_badge,
                   cover.media_key, cover.status AS cover_status, cover.is_demo AS cover_is_demo
            FROM properties p
            LEFT JOIN LATERAL (
                SELECT ph.media_key, ph.status, ph.is_demo FROM photos ph
                WHERE ph.property_id = p.id AND ph.purpose = 'listing_photo' AND ph.status = 'approved'
                  AND (NOT ph.is_demo OR NOT %(production)s)
                ORDER BY ph.sort_order, ph.created_at LIMIT 1) cover ON true
            JOIN available_rooms fr  ON fr.property_id = p.id
            JOIN property_vacancy pv ON pv.property_id = p.id
            LEFT JOIN safe_stay_badge b ON b.property_id = p.id
            WHERE p.listed
              AND lower(p.city) = lower(%(city)s)
              AND (%(locality)s::text IS NULL OR lower(p.locality) = lower(%(locality)s))
              AND (%(gender)s::text IS NULL OR p.gender_policy::text = %(gender)s)
              AND pv.last_verified_at > now() - make_interval(days => %(fresh_days)s)
        )
        SELECT * FROM listed
        WHERE %(a_badge)s::boolean IS NULL
           OR (safe_stay_badge, last_verified_at, id) < (%(a_badge)s, %(a_ts)s::timestamptz, %(a_id)s::uuid)
        ORDER BY safe_stay_badge DESC, last_verified_at DESC, id DESC
        LIMIT %(n)s
        """,
        {"city": city, "locality": locality, "gender": gender, "max_rent": max_rent_paise,
         "sharing": sharing, "fresh_days": settings.vacancy_fresh_days, "production": settings.is_production,
         "a_badge": after[0] if after else None, "a_ts": after[1] if after else None,
         "a_id": after[2] if after else None, "n": page.limit + 1},
    ).fetchall()
    result = make_page(rows, page.limit, scope="listings",
                       key=lambda r: [r["safe_stay_badge"], r["last_verified_at"].isoformat(), str(r["id"])])
    result["items"] = [r | {"cover_photo_url": public_photo_url(
        {"status": r["cover_status"], "media_key": r["media_key"], "is_demo": r["cover_is_demo"]})
        if r["media_key"] else None} for r in result["items"]]
    return result
