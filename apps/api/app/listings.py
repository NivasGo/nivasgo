"""Public search and listing data (Phase 3).

Privacy rules enforced here (tests in tests/test_search.py):
- No personal data: no residents, no owner phone, no street address.
- No real coordinates. Distances and the approximate map use `properties.public_location`, a point
  moved 150-400 m from the real one (migration 011); distances are rounded to 100 m.
- Only listed properties; search shows only listings with availability confirmed within
  VACANCY_HIDE_DAYS (14) and at least one matching bed. Past VACANCY_FRESH_DAYS (7) a card carries
  fresh = false ("Availability may be out of date") and the listing page does not state availability.
- Transit points come from `property_transit_public`: points the owner hid never show (migration 035).

Availability is derived from `bed_availability` (stays), never typed.
"""
from dataclasses import dataclass, field
from datetime import date
from typing import Any, Literal
from uuid import UUID
from zoneinfo import ZoneInfo

import psycopg

from app.config import settings
from app.errors import ApiError
from app.pagination import decode_cursor, make_page
from app.uploads import public_photo_urls

IST = ZoneInfo("Asia/Kolkata")

Sort = Literal["relevance", "rent", "distance", "updated", "rating", "newest"]
Gender = Literal["boys", "girls", "coed"]
# Keys of the property_types table (migration 025); tests/test_property_types.py keeps them in sync.
PropertyKind = Literal["pg", "hostel", "coliving", "student_housing"]

AMENITIES = ("wifi", "washing_machine", "laundry_service", "housekeeping", "power_backup", "ro_water",
             "hot_water", "cctv", "biometric_entry", "security_guard", "study_table", "wardrobe",
             "two_wheeler_parking", "car_parking", "lift", "gym", "tv_lounge", "fridge")
Amenity = Literal["wifi", "washing_machine", "laundry_service", "housekeeping", "power_backup", "ro_water",
                  "hot_water", "cctv", "biometric_entry", "security_guard", "study_table", "wardrobe",
                  "two_wheeler_parking", "car_parking", "lift", "gym", "tv_lounge", "fridge"]

# Default search radius around an anchor (metres) and the cap.
RADIUS_DEFAULT_M = {"locality": 4000, "landmark": 5000, "near": 5000}
RADIUS_MAX_M = 25000


@dataclass
class Anchor:
    kind: Literal["locality", "landmark", "near"]
    lat: float
    lng: float
    radius_m: int
    locality_id: UUID | None = None
    name: str | None = None
    name_te: str | None = None


@dataclass
class SearchFilters:
    city: str
    anchor: Anchor | None = None
    q: str | None = None
    gender: Gender | None = None
    kind: PropertyKind | None = None
    rent_min_paise: int | None = None
    rent_max_paise: int | None = None
    sharing: list[int] = field(default_factory=list)  # 4 means "4 or more"
    ac: bool = False
    attached_bath: bool = False
    food: Literal["included", "not_included"] | None = None
    veg_only: bool = False
    amenities: list[str] = field(default_factory=list)
    verified_only: bool = False
    move_in: date | None = None
    confirmed_within_hours: int | None = None
    # "Distance from": a place the person chose (office, college). Only measures and sorts; never filters.
    dist_from: Anchor | None = None
    sort: Sort = "relevance"


def city_row(conn: psycopg.Connection, city: str) -> dict:
    """The active city for a slug (case-insensitive, so "Hyderabad" works too)."""
    row = conn.execute("SELECT slug, name, name_te, state FROM cities WHERE slug = lower(%s) AND active",
                       (city,)).fetchone()
    if not row:
        raise ApiError(404, "city_not_found")
    return row


def resolve_text(conn: psycopg.Connection, city: str, text: str) -> tuple[str, str] | None:
    """What a typed search means, when it names a place: ("locality" | "landmark", slug). Tried in order:
    the exact name (English or Telugu) or slug, an alias ("Hitech City", "HITEC"), then the closest name
    with a small typo ("Madhapr"), using pg_trgm. None when the text is not a place (then it searches
    property names)."""
    q = " ".join(text.lower().split())
    if len(q) < 2:
        return None
    row = conn.execute(
        """SELECT kind, slug FROM (
               SELECT 'locality' AS kind, slug, 1 AS rank FROM localities
                WHERE city_slug = %(c)s AND (lower(name) = %(q)s OR name_te = %(raw)s OR slug = %(slug)s)
               UNION ALL
               SELECT 'landmark', slug, 2 FROM landmarks
                WHERE city_slug = %(c)s AND (lower(name) = %(q)s OR name_te = %(raw)s OR slug = %(slug)s)
               UNION ALL
               SELECT CASE WHEN locality_slug IS NULL THEN 'landmark' ELSE 'locality' END,
                      coalesce(locality_slug, landmark_slug), 3
                 FROM place_aliases WHERE city_slug = %(c)s AND alias = %(q)s
           ) x ORDER BY rank LIMIT 1""",
        {"c": city, "q": q, "raw": text.strip(), "slug": q.replace(" ", "-")}).fetchone()
    if row:
        return row["kind"], row["slug"]
    if len(q) < 4:
        return None
    # Typos: the most similar locality, landmark or alias name, if it is close enough.
    row = conn.execute(
        """SELECT kind, slug, sim FROM (
               SELECT 'locality' AS kind, slug, similarity(lower(name), %(q)s) AS sim
                 FROM localities WHERE city_slug = %(c)s
               UNION ALL
               SELECT 'landmark', slug, similarity(lower(name), %(q)s) FROM landmarks WHERE city_slug = %(c)s
               UNION ALL
               SELECT CASE WHEN locality_slug IS NULL THEN 'landmark' ELSE 'locality' END,
                      coalesce(locality_slug, landmark_slug), similarity(alias, %(q)s)
                 FROM place_aliases WHERE city_slug = %(c)s
           ) x WHERE sim >= 0.45 ORDER BY sim DESC, kind DESC LIMIT 1""",
        {"c": city, "q": q}).fetchone()
    return (row["kind"], row["slug"]) if row else None


def resolve_anchor(conn: psycopg.Connection, city: str, *, locality: str | None, landmark: str | None,
                   lat: float | None, lng: float | None, radius_km: float | None) -> Anchor | None:
    radius = int(radius_km * 1000) if radius_km else None
    if locality:
        row = conn.execute(
            """SELECT id, name, name_te, ST_Y(centroid::geometry) AS lat, ST_X(centroid::geometry) AS lng
               FROM localities WHERE city_slug = %s AND slug = %s""", (city, locality)).fetchone()
        if not row:
            raise ApiError(404, "locality_not_found")
        return Anchor("locality", row["lat"], row["lng"], radius or RADIUS_DEFAULT_M["locality"],
                      locality_id=row["id"], name=row["name"], name_te=row["name_te"])
    if landmark:
        row = conn.execute(
            """SELECT name, name_te, ST_Y(location::geometry) AS lat, ST_X(location::geometry) AS lng
               FROM landmarks WHERE city_slug = %s AND slug = %s""", (city, landmark)).fetchone()
        if not row:
            raise ApiError(404, "landmark_not_found")
        return Anchor("landmark", row["lat"], row["lng"], radius or RADIUS_DEFAULT_M["landmark"],
                      name=row["name"], name_te=row["name_te"])
    if (lat is None) != (lng is None):
        raise ApiError(422, "location_incomplete")
    if lat is not None and lng is not None:
        return Anchor("near", lat, lng, radius or RADIUS_DEFAULT_M["near"])
    return None


# Bed rows that match the room-level filters, then one row per property with the card fields.
_CARDS_SQL = """
WITH beds AS (
    SELECT ba.property_id, ba.sharing, ba.ac, ba.attached_bath, ba.monthly_rent_paise, ba.status
    FROM bed_availability ba
    WHERE (ba.status = 'available'
           OR (ba.status = 'on_notice' AND %(move_in)s::date IS NOT NULL AND ba.available_from <= %(move_in)s))
      AND (%(rent_min)s::bigint IS NULL OR ba.monthly_rent_paise >= %(rent_min)s)
      AND (%(rent_max)s::bigint IS NULL OR ba.monthly_rent_paise <= %(rent_max)s)
      AND (cardinality(%(sharing)s::int[]) = 0 OR ba.sharing = ANY(%(sharing)s)
           OR (4 = ANY(%(sharing)s) AND ba.sharing >= 4))
      AND (NOT %(ac)s OR ba.ac)
      AND (NOT %(bath)s OR ba.attached_bath)
), agg AS (
    SELECT property_id, count(*) AS available_beds, min(monthly_rent_paise) AS rent_from_paise,
           array_agg(DISTINCT sharing ORDER BY sharing) AS sharing_options,
           bool_or(ac) AS has_ac, bool_or(NOT ac) AS has_non_ac
    FROM beds GROUP BY property_id
), whole AS (
    -- Every bed, whatever its state: a name search still finds a full property and shows its usual rent.
    SELECT property_id, min(monthly_rent_paise) AS rent_from_paise,
           array_agg(DISTINCT sharing ORDER BY sharing) AS sharing_options,
           bool_or(ac) AS has_ac, bool_or(NOT ac) AS has_non_ac
    FROM bed_availability WHERE status <> 'repair' GROUP BY property_id
), base AS (
    SELECT p.id, p.slug, p.name, p.kind::text AS kind, p.gender_policy::text AS gender_policy,
           l.slug AS locality_slug, l.name AS locality, l.name_te AS locality_te,
           c.slug AS city_slug, c.name AS city, c.name_te AS city_te,
           p.food_included, p.veg_only, p.amenities,
           coalesce(agg.available_beds, 0) AS available_beds,
           coalesce(agg.rent_from_paise, whole.rent_from_paise) AS rent_from_paise,
           coalesce(agg.sharing_options, whole.sharing_options) AS sharing_options,
           coalesce(agg.has_ac, whole.has_ac) AS has_ac, coalesce(agg.has_non_ac, whole.has_non_ac) AS has_non_ac,
           pv.last_verified_at, p.created_at AS listed_at, coalesce(b.eligible, false) AS verified,
           pv.last_verified_at > now() - make_interval(days => %(fresh_days)s) AS fresh,
           tl.name AS transit_name, tl.name_te AS transit_name_te, tl.transit_mode,
           ptr.distance_m AS transit_distance_m,
           CASE WHEN rs.review_count >= 3 THEN rs.safety END AS safety_score,
           p.meals, p.gate_closes_at, p.warden_on_site,
           cc.checked_at AS cctv_checked_at, cc.cameras_working AS cctv_cameras_working,
           rs.bayesian_rating AS rating, coalesce(rs.review_count, 0)::int AS review_count,
           CASE WHEN %(from_point)s::text IS NOT NULL
                THEN round(ST_Distance(p.public_location, %(from_point)s::geography)::numeric, -2)::int
                WHEN %(anchored)s
                THEN round(ST_Distance(p.public_location, %(anchor)s::geography)::numeric, -2)::int
           END AS distance_m
    FROM properties p
    JOIN localities l        ON l.id = p.locality_id
    JOIN cities c            ON c.slug = l.city_slug
    LEFT JOIN agg            ON agg.property_id = p.id
    JOIN whole               ON whole.property_id = p.id
    JOIN property_vacancy pv ON pv.property_id = p.id
    LEFT JOIN safe_stay_badge b ON b.property_id = p.id
    LEFT JOIN property_review_stats rs ON rs.property_id = p.id
    LEFT JOIN property_transit_public ptr ON ptr.property_id = p.id AND ptr.public_rank = 1
    LEFT JOIN landmarks tl ON tl.id = ptr.landmark_id
    LEFT JOIN LATERAL (SELECT checked_at, cameras_working FROM cctv_checks
                       WHERE property_id = p.id ORDER BY checked_at DESC LIMIT 1) cc ON true
    WHERE p.listed
      AND c.slug = %(city)s
      AND pv.last_verified_at > now() - make_interval(days => %(hide_days)s)
      AND (%(within_hours)s::int IS NULL OR pv.last_verified_at > now() - make_interval(hours => %(within_hours)s))
      AND (%(gender)s::text IS NULL OR p.gender_policy::text = %(gender)s)
      AND (%(kind)s::text IS NULL OR p.kind::text = %(kind)s)
      AND (%(food)s::text IS NULL OR p.food_included = (%(food)s = 'included'))
      AND (NOT %(veg_only)s OR (p.food_included AND p.veg_only))
      AND p.amenities @> %(amenities)s::text[]
      AND (agg.property_id IS NOT NULL OR (%(q)s::text IS NOT NULL AND NOT %(room_filtered)s))
      AND (NOT %(verified_only)s OR coalesce(b.eligible, false))
      AND (%(q)s::text IS NULL OR position(%(q)s IN lower(p.name)) > 0
           OR position(%(q)s IN lower(l.name)) > 0
           OR (length(%(q)s) >= 4 AND similarity(lower(p.name), %(q)s) >= 0.35))
      AND (NOT %(anchored)s
           OR ST_DWithin(p.public_location, %(anchor)s::geography, %(radius)s)
           OR p.locality_id = %(anchor_locality)s)
)
"""

# Sort -> (ORDER BY, cursor comparison, cursor key). Every key ends in id, so pages are stable.
_SORTS: dict[str, tuple[str, str, Any]] = {
    "relevance": (
        "verified DESC, (last_verified_at AT TIME ZONE 'Asia/Kolkata')::date DESC, "
        "coalesce(distance_m, 0) ASC, id DESC",
        "(verified::int, (last_verified_at AT TIME ZONE 'Asia/Kolkata')::date, -coalesce(distance_m, 0), id)"
        " < (%(c0)s::int, %(c1)s::date, %(c2)s::int, %(c3)s::uuid)",
        lambda r: [int(r["verified"]), r["last_verified_at"].astimezone(IST).date().isoformat(),
                   -(r["distance_m"] or 0), str(r["id"])],
    ),
    "rent": ("rent_from_paise ASC, id ASC", "(rent_from_paise, id) > (%(c0)s::bigint, %(c1)s::uuid)",
             lambda r: [r["rent_from_paise"], str(r["id"])]),
    "distance": ("distance_m ASC, id ASC", "(distance_m, id) > (%(c0)s::int, %(c1)s::uuid)",
                 lambda r: [r["distance_m"], str(r["id"])]),
    # Bayesian rating (property_review_stats): listings without reviews come last.
    "rating": ("coalesce(rating, 0) DESC, id DESC",
               "(coalesce(rating, 0), id) < (%(c0)s::numeric, %(c1)s::uuid)",
               lambda r: [str(r["rating"] or 0), str(r["id"])]),
    # Newest on NivasGo first (when the property was added).
    "newest": ("listed_at DESC, id DESC", "(listed_at, id) < (%(c0)s::timestamptz, %(c1)s::uuid)",
               lambda r: [r["listed_at"].isoformat(), str(r["id"])]),
    "updated": ("last_verified_at DESC, id DESC", "(last_verified_at, id) < (%(c0)s::timestamptz, %(c1)s::uuid)",
                lambda r: [r["last_verified_at"].isoformat(), str(r["id"])]),
}

def _params(f: SearchFilters) -> dict:
    a = f.anchor
    return {
        "city": f.city, "move_in": f.move_in, "rent_min": f.rent_min_paise, "rent_max": f.rent_max_paise,
        "sharing": f.sharing, "ac": f.ac, "bath": f.attached_bath, "gender": f.gender, "kind": f.kind,
        "food": f.food, "veg_only": f.veg_only, "amenities": f.amenities, "verified_only": f.verified_only,
        "q": f.q.strip().lower() if f.q and f.q.strip() else None,
        # A property with no Available bed is listed only for a name search with no bed-level filter.
        "room_filtered": bool(f.rent_min_paise or f.rent_max_paise or f.sharing or f.ac or f.attached_bath
                              or f.move_in),
        "fresh_days": settings.vacancy_fresh_days, "hide_days": settings.vacancy_hide_days,
        "within_hours": f.confirmed_within_hours,
        "anchored": a is not None,
        "anchor": f"SRID=4326;POINT({a.lng} {a.lat})" if a else None,
        "radius": a.radius_m if a else None, "anchor_locality": a.locality_id if a else None,
        "from_point": (f"SRID=4326;POINT({f.dist_from.lng} {f.dist_from.lat})" if f.dist_from else None),
    }


def _card_facts(r: dict) -> dict:
    """Card fields built from the flat SQL row: nearest transit point, latest CCTV check, freshness."""
    r["availability_updated_at"] = r["last_verified_at"]
    r["transit"] = ({"name": r["transit_name"], "name_te": r["transit_name_te"], "mode": r["transit_mode"],
                     "distance_m": r["transit_distance_m"]} if r.get("transit_name") else None)
    r["cctv"] = ({"checked_at": r["cctv_checked_at"], "cameras_working": r["cctv_cameras_working"]}
                 if r.get("cctv_checked_at") else None)
    r["food_veg"] = r["food_included"]
    r["food_nonveg"] = r["food_included"] and not r["veg_only"]
    return r


def _with_photos(conn: psycopg.Connection, rows: list[dict]) -> list[dict]:
    """Adds cover photo (approved, CDN) and photo count. Demo photos are never served in production."""
    if not rows:
        return rows
    ids = [r["id"] for r in rows]
    photos = conn.execute(
        """SELECT DISTINCT ON (property_id) property_id, media_key, label::text AS label, width, height, is_demo,
                  has_variants, count(*) OVER (PARTITION BY property_id) AS n
           FROM photos
           WHERE property_id = ANY(%(ids)s) AND purpose = 'listing_photo' AND status = 'approved'
             AND (NOT is_demo OR NOT %(production)s)
           ORDER BY property_id, sort_order, created_at""",
        {"ids": ids, "production": settings.is_production}).fetchall()
    by_id = {p["property_id"]: p for p in photos}
    for r in rows:
        _card_facts(r)
        p = by_id.get(r["id"])
        r["photo_count"] = p["n"] if p else 0
        r["cover_photo"] = {**public_photo_urls({"status": "approved", **p}),
                            "label": p["label"], "width": p["width"], "height": p["height"]} if p else None
    return rows


def search(conn: psycopg.Connection, f: SearchFilters, *, cursor: str | None, limit: int) -> dict:
    if f.sort == "distance" and f.anchor is None and f.dist_from is None:
        raise ApiError(422, "sort_needs_location")
    order, after_sql, key = _SORTS[f.sort]
    scope = f"listings:{f.sort}"
    after = decode_cursor(cursor, scope=scope)
    params = _params(f) | {"n": limit + 1}
    where = ""
    if after:
        where = "WHERE " + after_sql
        params |= {f"c{i}": v for i, v in enumerate(after)}
    rows = conn.execute(_CARDS_SQL + f"SELECT * FROM base {where} ORDER BY {order} LIMIT %(n)s", params).fetchall()
    page = make_page(rows, limit, scope=scope, key=key)
    page["items"] = _with_photos(conn, page["items"])
    totals = conn.execute(_CARDS_SQL + "SELECT count(*) AS listings, coalesce(sum(available_beds), 0) AS beds "
                          "FROM base", _params(f)).fetchone()
    page["total_listings"] = totals["listings"]
    page["total_available_beds"] = int(totals["beds"])
    return page


def cards_by_id(conn: psycopg.Connection, ids: list[UUID]) -> dict[UUID, dict]:
    """Cards for given properties regardless of filters/freshness (shortlist). Unlisted or stale
    properties come back with listed/fresh flags so the UI can explain why."""
    if not ids:
        return {}
    rows = conn.execute(
        """SELECT p.id, p.slug, p.name, p.kind::text AS kind, p.gender_policy::text AS gender_policy,
                  l.slug AS locality_slug, l.name AS locality, l.name_te AS locality_te,
                  c.slug AS city_slug, c.name AS city, c.name_te AS city_te,
                  p.food_included, p.veg_only, p.amenities, p.listed,
                  count(ba.bed_id) FILTER (WHERE ba.status = 'available') AS available_beds,
                  coalesce(min(ba.monthly_rent_paise) FILTER (WHERE ba.status = 'available'),
                           min(ba.monthly_rent_paise)) AS rent_from_paise,
                  coalesce(array_agg(DISTINCT ba.sharing ORDER BY ba.sharing)
                           FILTER (WHERE ba.sharing IS NOT NULL), '{}') AS sharing_options,
                  coalesce(bool_or(ba.ac), false) AS has_ac, coalesce(bool_or(NOT ba.ac), false) AS has_non_ac,
                  pv.last_verified_at, coalesce(b.eligible, false) AS verified, NULL::int AS distance_m,
                  coalesce(pv.last_verified_at > now() - make_interval(days => %(fresh)s), false) AS fresh,
                  rs.bayesian_rating AS rating, coalesce(rs.review_count, 0)::int AS review_count,
                  tl.name AS transit_name, tl.name_te AS transit_name_te, tl.transit_mode,
                  ptr.distance_m AS transit_distance_m,
                  CASE WHEN rs.review_count >= 3 THEN rs.safety END AS safety_score,
                  p.meals, p.gate_closes_at, p.warden_on_site,
                  cc.checked_at AS cctv_checked_at, cc.cameras_working AS cctv_cameras_working
           FROM properties p
           JOIN localities l ON l.id = p.locality_id
           JOIN cities c ON c.slug = l.city_slug
           JOIN property_vacancy pv ON pv.property_id = p.id
           LEFT JOIN safe_stay_badge b ON b.property_id = p.id
           LEFT JOIN bed_availability ba ON ba.property_id = p.id
           LEFT JOIN property_review_stats rs ON rs.property_id = p.id
           LEFT JOIN property_transit_public ptr ON ptr.property_id = p.id AND ptr.public_rank = 1
           LEFT JOIN landmarks tl ON tl.id = ptr.landmark_id
           LEFT JOIN LATERAL (SELECT checked_at, cameras_working FROM cctv_checks
                              WHERE property_id = p.id ORDER BY checked_at DESC LIMIT 1) cc ON true
           WHERE p.id = ANY(%(ids)s)
           GROUP BY p.id, l.id, c.slug, pv.last_verified_at, b.eligible, rs.bayesian_rating, rs.review_count,
                    rs.safety, tl.id, ptr.distance_m, cc.checked_at, cc.cameras_working""",
        {"ids": ids, "fresh": settings.vacancy_fresh_days}).fetchall()
    return {r["id"]: r for r in _with_photos(conn, rows)}


def listing_detail(conn: psycopg.Connection, slug: str) -> dict:
    p = conn.execute(
        """SELECT p.id, p.slug, p.name, p.kind::text AS kind, p.gender_policy::text AS gender_policy,
                  p.description, p.food_included, p.veg_only, p.meals, p.food_menu, p.amenities,
                  p.house_rules, p.gate_closes_at, p.visitors_until, p.notice_days, p.operating_since,
                  p.manager_display_name, p.rent_includes, p.updated_at, p.booking_amount_paise, p.video_visits,
                  p.electricity, p.electricity_fixed_paise, p.electricity_unit_paise, p.warden_on_site,
                  p.visitors_from,
                  l.slug AS locality_slug, l.name AS locality, l.name_te AS locality_te,
                  c.slug AS city_slug, c.name AS city, c.name_te AS city_te, c.state,
                  pv.last_verified_at,
                  coalesce(pv.last_verified_at > now() - make_interval(days => %(fresh)s), false) AS fresh,
                  coalesce(b.eligible, false) AS verified,
                  round(ST_Y(coalesce(p.public_location, l.centroid)::geometry)::numeric, 3)::float8 AS approx_lat,
                  round(ST_X(coalesce(p.public_location, l.centroid)::geometry)::numeric, 3)::float8 AS approx_lng,
                  p.public_location IS NOT NULL AS has_location, o.name AS operator_name,
                  coalesce(o.legal_name, o.name) AS payee_name
           FROM properties p
           JOIN localities l ON l.id = p.locality_id
           JOIN cities c ON c.slug = l.city_slug
           JOIN operators o ON o.id = p.operator_id
           JOIN property_vacancy pv ON pv.property_id = p.id
           LEFT JOIN safe_stay_badge b ON b.property_id = p.id
           WHERE p.slug = %(slug)s AND p.listed""",
        {"slug": slug, "fresh": settings.vacancy_fresh_days}).fetchone()
    if not p:
        raise ApiError(404, "listing_not_found")

    rooms = conn.execute(
        """SELECT sharing, ac, attached_bath, monthly_rent_paise AS rent_paise, deposit_paise,
                  count(*) FILTER (WHERE status = 'available') AS available_beds,
                  min(available_from) FILTER (WHERE status = 'on_notice') AS next_available_on,
                  count(*) AS total_beds, array_agg(DISTINCT floor ORDER BY floor) AS floors
           FROM bed_availability WHERE property_id = %s AND status <> 'repair'
           GROUP BY sharing, ac, attached_bath, monthly_rent_paise, deposit_paise
           ORDER BY monthly_rent_paise DESC, sharing""", (p["id"],)).fetchall()
    # Two room types that read the same ("3 sharing · non-AC · common bathroom") at different rents: say which
    # floor each is on, so the choice and its price make sense.
    for r in rooms:
        r["shares_description"] = sum(
            (o["sharing"], o["ac"], o["attached_bath"]) == (r["sharing"], r["ac"], r["attached_bath"])
            for o in rooms) > 1
    if not p["fresh"]:  # unconfirmed availability is not shown as fact
        for r in rooms:
            r["available_beds"] = None
            r["next_available_on"] = None

    photos = conn.execute(
        """SELECT media_key, label::text AS label, width, height, is_demo, has_variants FROM photos
           WHERE property_id = %(id)s AND purpose = 'listing_photo' AND status = 'approved'
             AND (NOT is_demo OR NOT %(production)s)
           ORDER BY sort_order, created_at""", {"id": p["id"], "production": settings.is_production}).fetchall()

    checks = conn.execute(
        """SELECT doc_type::text AS kind, expires_on AS valid_until FROM compliance_status
           WHERE property_id = %s AND status IN ('valid', 'expiring') ORDER BY doc_type""", (p["id"],)).fetchall()
    # Every check the listing page shows (part C), with its state: an expired one says "Renewal pending".
    all_checks = conn.execute(
        """SELECT DISTINCT ON (doc_type) doc_type::text AS kind, status, expires_on AS valid_until
           FROM compliance_status WHERE property_id = %s AND doc_type <> 'labour_licence'
           ORDER BY doc_type, rules_version DESC""", (p["id"],)).fetchall()
    checked_at = conn.execute(
        """SELECT greatest((SELECT max(verified_at) FROM compliance_documents WHERE property_id = %(id)s),
                           (SELECT max(checked_at) FROM cctv_checks WHERE property_id = %(id)s)) AS at""",
        {"id": p["id"]}).fetchone()["at"]
    cctv = conn.execute(
        """SELECT checked_at, cameras_total, cameras_working FROM cctv_checks
           WHERE property_id = %s ORDER BY checked_at DESC LIMIT 1""", (p["id"],)).fetchone()
    # The Safe Stay badge's police condition (migration 037), as a yes/no: never a count or a name.
    police_done = conn.execute(
        """SELECT NOT EXISTS (SELECT 1 FROM unnest(reasons) r WHERE r LIKE 'police_verification:%%') AS done
           FROM safe_stay_badge WHERE property_id = %s""", (p["id"],)).fetchone()

    nearby = []
    if p["has_location"]:
        nearby = conn.execute(
            """SELECT lm.name, lm.name_te, lm.kind::text AS kind,
                      round(ST_Distance(p.public_location, lm.location)::numeric, -2)::int AS distance_m
               FROM properties p JOIN landmarks lm ON ST_DWithin(p.public_location, lm.location, 6000)
               WHERE p.id = %s ORDER BY distance_m LIMIT 4""", (p["id"],)).fetchall()

    transit = conn.execute(
        """SELECT lm.name, lm.name_te, lm.transit_mode AS mode, t.distance_m
           FROM property_transit_public t JOIN landmarks lm ON lm.id = t.landmark_id
           WHERE t.property_id = %s ORDER BY t.public_rank""", (p["id"],)).fetchall()

    stats = conn.execute("SELECT * FROM property_review_stats WHERE property_id = %s", (p["id"],)).fetchone()
    reply = conn.execute("SELECT median_reply_minutes FROM property_reply_times WHERE property_id = %s",
                         (p["id"],)).fetchone()

    available = [r for r in rooms if r["available_beds"]]
    return p | {
        "reviews": ({"rating": stats["bayesian_rating"], "average": stats["average_rating"],
                     "count": stats["review_count"], "safety": stats["safety"], "cleanliness": stats["cleanliness"],
                     "food": stats["food"], "owner_warden": stats["owner_warden"], "value": stats["value"],
                     "deposit_refund_percent": stats["deposit_refund_percent"]} if stats else None),
        "reply_minutes": reply["median_reply_minutes"] if reply else None,
        "rooms": rooms,
        "available_beds": sum(r["available_beds"] or 0 for r in rooms),
        "rent_from_paise": min((r["rent_paise"] for r in (available or rooms)), default=None),
        "photos": [{**public_photo_urls({"status": "approved", **ph}),
                    "label": ph["label"], "width": ph["width"], "height": ph["height"]} for ph in photos],
        "verification": {
            "checks": checks,
            "all_checks": all_checks,
            "checked_at": checked_at,
            "cctv": ({"checked_at": cctv["checked_at"], "cameras_total": cctv["cameras_total"],
                      "cameras_working": cctv["cameras_working"]} if cctv else None),
            "residents_police_verified": bool(police_done and police_done["done"]),
        },
        "approx_location": {"lat": p["approx_lat"], "lng": p["approx_lng"],
                            "radius_m": 600 if p["has_location"] else 1500},
        "nearby": nearby,
        "transit": transit,
        "safety_score": stats["safety"] if stats and stats["review_count"] >= 3 else None,
        "availability_updated_at": p["last_verified_at"],
        "food_veg": p["food_included"],
        "food_nonveg": p["food_included"] and not p["veg_only"],
        "electricity": {"terms": p["electricity"], "fixed_paise": p["electricity_fixed_paise"],
                        "unit_paise": p["electricity_unit_paise"]},
        "manager_name": p["manager_display_name"] or p["operator_name"],
        "payee_name": p["payee_name"],
    }
