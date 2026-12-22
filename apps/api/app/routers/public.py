"""Public, unauthenticated endpoints for the tenant site, the app and SEO pages.

Never returns personal data, a street address or real coordinates (see app/listings.py).
"""
from datetime import date, datetime, time
from typing import Annotated, Literal
from uuid import UUID

import psycopg
from fastapi import APIRouter, Depends, Query
from pydantic import BaseModel, Field

from app import listings
from app.config import settings
from app.db import get_conn
from app.errors import ApiError
from app.integrations import maps
from app.languages import Language
from app.pagination import Page, PageParams, page_params
from app.security import ratelimit

router = APIRouter(prefix="/public", tags=["public"])

GenderPolicy = Literal["boys", "girls", "coed"]
PropertyKind = listings.PropertyKind
PhotoLabel = Literal["room", "bathroom", "food", "building", "other"]


# --- cities and localities ---------------------------------------------------------------------

class CitySummary(BaseModel):
    slug: str
    name: str
    name_te: str
    state: str
    listings: int = Field(description="Listed properties in search (availability confirmed within VACANCY_HIDE_DAYS) "
                                      "with a bed available")
    available_beds: int


class LocalitySummary(BaseModel):
    slug: str
    name: str
    name_te: str | None
    popular: bool
    listings: int
    available_beds: int
    lat: float = Field(description="Public centre of the locality (not a property)")
    lng: float
    rent_from_paise: int | None = Field(default=None, description="Lowest rent of an available bed (fresh listings)")
    blurb: str | None = Field(default=None, description="One line about the area")
    blurb_te: str | None = None


_COUNTS = """
    SELECT p.locality_id, count(*) AS listings, sum(v.n) AS available_beds, min(v.rent) AS rent_from_paise
    FROM properties p
    JOIN property_vacancy pv ON pv.property_id = p.id
    JOIN LATERAL (SELECT count(*) AS n, min(ba.monthly_rent_paise) AS rent FROM bed_availability ba
                  WHERE ba.property_id = p.id AND ba.status = 'available') v ON v.n > 0
    WHERE p.listed AND pv.last_verified_at > now() - make_interval(days => %(shown)s)
    GROUP BY p.locality_id
"""


@router.get("/cities", response_model=list[CitySummary])
def list_cities(conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Active cities with counts of fresh listings and available beds."""
    return conn.execute(
        f"""WITH counts AS ({_COUNTS})
            SELECT c.slug, c.name, c.name_te, c.state,
                   coalesce(sum(k.listings), 0)::int AS listings,
                   coalesce(sum(k.available_beds), 0)::int AS available_beds
            FROM cities c
            LEFT JOIN localities l ON l.city_slug = c.slug
            LEFT JOIN counts k ON k.locality_id = l.id
            WHERE c.active GROUP BY c.slug ORDER BY c.name""",
        {"shown": settings.vacancy_hide_days}).fetchall()


class PropertyType(BaseModel):
    key: PropertyKind
    label_en: str
    label_te: str
    label_hi: str
    icon: str
    sort: int


@router.get("/property-types", response_model=list[PropertyType])
def list_property_types(conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """The kinds of place NivasGo lists (PG, hostel, co-living, student housing), labelled, in display order."""
    return conn.execute(
        "SELECT key, label_en, label_te, label_hi, icon, sort FROM property_types ORDER BY sort").fetchall()


@router.get("/cities/{city}/localities", response_model=list[LocalitySummary])
def list_localities(city: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """All localities of a city (popular first, then by listings), with counts and public centres."""
    city = listings.city_row(conn, city)["slug"]
    return conn.execute(
        f"""WITH counts AS ({_COUNTS})
            SELECT l.slug, l.name, l.name_te, l.popular,
                   coalesce(k.listings, 0)::int AS listings, coalesce(k.available_beds, 0)::int AS available_beds,
                   ST_Y(l.centroid::geometry) AS lat, ST_X(l.centroid::geometry) AS lng,
                   k.rent_from_paise, l.blurb, l.blurb_te
            FROM localities l LEFT JOIN counts k ON k.locality_id = l.id
            WHERE l.city_slug = %(city)s
            ORDER BY l.popular DESC, coalesce(k.listings, 0) DESC, l.name""",
        {"city": city, "shown": settings.vacancy_hide_days}).fetchall()


class NearbyArea(BaseModel):
    slug: str
    name: str
    name_te: str | None


class PlaceShortcut(BaseModel):
    icon: Literal["office", "college"]
    name: str
    name_te: str
    locality_slug: str | None = Field(description="Search this locality, or ...")
    landmark_slug: str | None = Field(description="... around this landmark")
    nearby: list[NearbyArea] = Field(description="Up to 3 nearby areas with places available, nearest first")


@router.get("/cities/{city}/shortcuts", response_model=list[PlaceShortcut])
def list_shortcuts(city: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """'Near your college or office' on the home page: offices and colleges people search by, each with the
    nearby areas that have places available (within 5 km)."""
    city = listings.city_row(conn, city)["slug"]
    return conn.execute(
        f"""WITH counts AS ({_COUNTS}),
            target AS (
                SELECT s.*, coalesce(lm.location, l.centroid) AS point, l.id AS own_locality
                FROM place_shortcuts s
                LEFT JOIN landmarks lm ON lm.city_slug = s.city_slug AND lm.slug = s.landmark_slug
                LEFT JOIN localities l ON l.city_slug = s.city_slug AND l.slug = s.locality_slug
                WHERE s.city_slug = %(city)s)
            SELECT t.icon, t.name, t.name_te, t.locality_slug, t.landmark_slug,
                   coalesce((SELECT json_agg(json_build_object('slug', n.slug, 'name', n.name, 'name_te', n.name_te)
                                             ORDER BY n.d)
                             FROM (SELECT l2.slug, l2.name, l2.name_te, ST_Distance(l2.centroid, t.point) AS d
                                   FROM localities l2 JOIN counts k ON k.locality_id = l2.id
                                   WHERE l2.city_slug = t.city_slug AND ST_DWithin(l2.centroid, t.point, 5000)
                                   ORDER BY d LIMIT 3) n), '[]') AS nearby
            FROM target t ORDER BY t.rank""",
        {"city": city, "shown": settings.vacancy_hide_days}).fetchall()


# --- places autocomplete -----------------------------------------------------------------------

class Place(BaseModel):
    kind: Literal["locality", "landmark", "listing", "place"]
    landmark_kind: Literal["office", "college", "metro", "railway", "bus", "hospital", "area"] | None = Field(
        default=None, description="Landmarks only: what it is (transit landmarks say metro, railway or bus)")
    places: int | None = Field(
        default=None,
        description="Places search would show (listed, availability confirmed lately, a bed available) in the "
                    "area, or within 2 km of the landmark (public locations only); null for listings and "
                    "provider places")
    slug: str | None = Field(description="Locality/landmark/listing slug; null for provider places")
    name: str
    name_te: str | None
    secondary: str | None = Field(description="Locality for listings, city for others")
    ref: str | None = Field(description="Provider places: resolve with GET /public/places/resolve")
    lat: float | None = Field(description="Provider places whose point is already known")
    lng: float | None


@router.get("/places", response_model=list[Place])
def search_places(
    city: str,
    q: str = Query(min_length=2, max_length=80),
    conn: psycopg.Connection = Depends(get_conn, scope="function"),
):
    """Autocomplete for the search box: areas first, then colleges, offices and metro, then listing names in
    the city (English or Telugu), each area or landmark with its count of places. If fewer than three match and a
    maps provider is configured, its suggestions follow."""
    c = listings.city_row(conn, city)
    city = c["slug"]
    needle = q.strip().lower()
    rows = conn.execute(
        """WITH open AS (  -- the places search would show: listed, availability confirmed lately, a bed available
                SELECT p.locality_id, p.public_location
                FROM properties p JOIN property_vacancy pv ON pv.property_id = p.id
                WHERE p.listed AND pv.last_verified_at > now() - make_interval(days => %(shown)s)
                  AND EXISTS (SELECT 1 FROM bed_availability ba
                              WHERE ba.property_id = p.id AND ba.status = 'available'))
           (SELECT 'locality' AS kind, slug, name, name_te, %(city_name)s AS secondary,
                   NULL::float8 AS lat, NULL::float8 AS lng, NULL::text AS landmark_kind,
                   (SELECT count(*)::int FROM open WHERE open.locality_id = localities.id) AS places,
                   0 AS grp,
                   CASE WHEN lower(name) LIKE %(prefix)s OR name_te LIKE %(prefix_raw)s THEN 0 ELSE 1 END AS rank,
                   similarity(lower(name), %(q)s) AS sim
            FROM localities WHERE city_slug = %(city)s
              AND (lower(name) %% %(q)s OR position(%(q)s IN lower(name)) > 0
                   OR position(%(q_raw)s IN coalesce(name_te, '')) > 0))
           UNION ALL
           (SELECT 'landmark', slug, name, name_te, %(city_name)s, NULL, NULL,
                   CASE WHEN kind = 'transit' THEN transit_mode ELSE kind::text END,
                   (SELECT count(*)::int FROM open
                    WHERE open.public_location IS NOT NULL
                      AND ST_DWithin(open.public_location, landmarks.location, 2000)),
                   CASE WHEN kind = 'area' THEN 0 ELSE 1 END,
                   CASE WHEN lower(name) LIKE %(prefix)s THEN 0 ELSE 1 END, similarity(lower(name), %(q)s)
            FROM landmarks WHERE city_slug = %(city)s
              AND (lower(name) %% %(q)s OR position(%(q)s IN lower(name)) > 0
                   OR position(%(q_raw)s IN coalesce(name_te, '')) > 0))
           UNION ALL
           (SELECT 'listing', p.slug, p.name, NULL, l.name, NULL, NULL, NULL, NULL, 2,
                   CASE WHEN lower(p.name) LIKE %(prefix)s THEN 2 ELSE 3 END, similarity(lower(p.name), %(q)s)
            FROM properties p JOIN localities l ON l.id = p.locality_id
            WHERE p.listed AND l.city_slug = %(city)s
              AND (lower(p.name) %% %(q)s OR position(%(q)s IN lower(p.name)) > 0))
           ORDER BY grp, rank, sim DESC, name LIMIT 8""",
        {"city": city, "city_name": c["name"], "q": needle, "shown": settings.vacancy_hide_days, "q_raw": q.strip(),
         "prefix": needle.replace("%", "").replace("_", "") + "%",
         "prefix_raw": q.strip().replace("%", "").replace("_", "") + "%"}).fetchall()
    places = [Place(ref=None, **{k: r[k] for k in ("kind", "landmark_kind", "places", "slug", "name", "name_te",
                                                   "secondary", "lat", "lng")})
              for r in rows]
    if len(places) < 3:
        for s in maps.autocomplete(conn, q.strip(), city=c)[: 8 - len(places)]:
            places.append(Place(kind="place", slug=None, name=s.name, name_te=None, secondary=s.secondary,
                                ref=s.ref, lat=s.lat, lng=s.lng))
    return places


class PlacePoint(BaseModel):
    lat: float
    lng: float


@router.get("/places/resolve", response_model=PlacePoint)
def resolve_place(ref: str = Query(min_length=3, max_length=300, pattern=r"^[a-z]+:[A-Za-z0-9_\-:.]+$")):
    """Coordinates of a provider suggestion, for one search (not stored)."""
    point = maps.resolve(ref)
    if not point:
        raise ApiError(404, "place_not_found")
    return {"lat": point[0], "lng": point[1]}


# --- search ------------------------------------------------------------------------------------

class CoverPhoto(BaseModel):
    url: str = Field(description="The full photo (1600 px wide)")
    thumb_url: str | None = Field(description="320 px wide copy; null when it does not exist: use url")
    card_url: str | None = Field(description="720 px wide copy; null when it does not exist: use url")
    label: PhotoLabel
    width: int
    height: int


class TransitPoint(BaseModel):
    name: str
    name_te: str | None
    mode: Literal["metro", "railway", "bus"]
    distance_m: int = Field(description="From the approximate (public) location, rounded to 100 m")


class CardCctv(BaseModel):
    checked_at: datetime
    cameras_working: int


class ListingCard(BaseModel):
    id: UUID
    slug: str
    name: str
    kind: PropertyKind
    gender_policy: GenderPolicy
    locality_slug: str
    locality: str
    locality_te: str | None
    city_slug: str
    city: str
    city_te: str
    food_included: bool
    veg_only: bool
    amenities: list[str]
    available_beds: int
    rent_from_paise: int | None
    sharing_options: list[int]
    has_ac: bool
    has_non_ac: bool
    last_verified_at: datetime | None = Field(description="When availability was last confirmed")
    fresh: bool = Field(description="Availability confirmed within VACANCY_FRESH_DAYS; false: show "
                                    "'Availability may be out of date'")
    verified: bool = Field(description="Safe-stay checks passed (documents + CCTV)")
    distance_m: int | None = Field(description="From the search point, approximate (100 m); null if none")
    rating: float | None = Field(default=None, description="Bayesian average of published reviews (1-5)")
    review_count: int = 0
    photo_count: int
    cover_photo: CoverPhoto | None
    availability_updated_at: datetime | None = Field(
        description="When availability was last confirmed (derived from bed confirmations and stays)")
    transit: TransitPoint | None = Field(description="Nearest metro, railway or bus point within 3 km")
    safety_score: float | None = Field(description="Residents' average safety rating (1-5); null under 3 reviews")
    meals: list[Literal["breakfast", "lunch", "dinner"]]
    gate_closes_at: time | None
    warden_on_site: bool
    cctv: CardCctv | None = Field(description="Latest CCTV check: cameras working and when")
    food_veg: bool = Field(description="Vegetarian food served")
    food_nonveg: bool = Field(description="Non-vegetarian food served")


class SearchAnchor(BaseModel):
    kind: Literal["locality", "landmark", "near"]
    name: str | None
    name_te: str | None
    radius_m: int


class DistanceFrom(BaseModel):
    name: str | None
    name_te: str | None


class ListingSearchPage(Page[ListingCard]):
    total_listings: int
    total_available_beds: int
    anchor: SearchAnchor | None
    distance_from: DistanceFrom | None = Field(
        default=None, description="The place distances are measured from, when one was chosen")


SharingChoice = Annotated[int, Field(ge=1, le=4, description="4 means 4 or more")]


@router.get("/listings", response_model=ListingSearchPage)
def search_listings(
    city: str = Query(description="City slug, e.g. hyderabad"),
    locality: str | None = Query(default=None, description="Locality slug: searches around its centre"),
    landmark: str | None = Query(default=None, description="Landmark slug"),
    lat: float | None = Query(default=None, ge=6, le=37, description="Near a point (device location)"),
    lng: float | None = Query(default=None, ge=68, le=98),
    radius_km: float | None = Query(default=None, gt=0, le=listings.RADIUS_MAX_M / 1000),
    q: str | None = Query(default=None, max_length=80,
                          description="Typed text: a place name (locality, landmark, alias; typos allowed) "
                                      "searches around that place, anything else matches property names"),
    gender: GenderPolicy | None = None,
    kind: PropertyKind | None = None,
    rent_min_paise: int | None = Query(default=None, ge=0),
    rent_max_paise: int | None = Query(default=None, gt=0),
    sharing: list[SharingChoice] = Query(default=[]),
    ac: bool = False,
    attached_bath: bool = False,
    food: Literal["included", "not_included"] | None = None,
    veg_only: bool = False,
    amenities: list[listings.Amenity] = Query(default=[]),
    verified_only: bool = False,
    move_in: date | None = Query(default=None, description="Also beds on notice that are available by then"),
    from_locality: str | None = Query(default=None, description="Distance from this locality (measures, no filter)"),
    from_landmark: str | None = Query(default=None, description="Distance from this landmark (office, college)"),
    from_lat: float | None = Query(default=None, ge=6, le=37,
                                   description="Distance from a point the person chose (rounded to ~100 m)"),
    from_lng: float | None = Query(default=None, ge=68, le=98),
    from_name: str | None = Query(default=None, max_length=80, description="Display name for from_lat/from_lng"),
    confirmed_within_hours: int | None = Query(
        default=None, ge=1, le=168, description="Only listings whose availability was confirmed this recently"),
    sort: listings.Sort = "relevance",
    page: PageParams = Depends(page_params),
    conn: psycopg.Connection = Depends(get_conn, scope="function"),
):
    """Listings with at least one matching bed and availability confirmed recently. Cursor-paginated;
    totals count all matching listings and beds."""
    city = listings.city_row(conn, city)["slug"]
    # Typed text that names a place (a locality, landmark or alias, typos allowed) searches exactly like
    # choosing that place from the suggestions; other text searches property names.
    if q and q.strip() and not (locality or landmark or lat is not None or lng is not None):
        place = listings.resolve_text(conn, city, q)
        if place:
            locality, landmark = (place[1], None) if place[0] == "locality" else (None, place[1])
            q = None
    anchor = listings.resolve_anchor(conn, city, locality=locality, landmark=landmark, lat=lat, lng=lng,
                                     radius_km=radius_km)
    dist_from = None
    if from_locality or from_landmark:
        dist_from = listings.resolve_anchor(conn, city, locality=from_locality, landmark=from_landmark,
                                            lat=None, lng=None, radius_km=None)
    elif from_lat is not None or from_lng is not None:
        if from_lat is None or from_lng is None:
            raise ApiError(422, "location_incomplete")
        # Rounded before use: the point is never more precise than ~100 m (it may be someone's office).
        dist_from = listings.Anchor("near", round(from_lat, 3), round(from_lng, 3), 0,
                                    name=(from_name or "").strip() or None)
    f = listings.SearchFilters(
        city=city, anchor=anchor, q=q, gender=gender, kind=kind, rent_min_paise=rent_min_paise,
        rent_max_paise=rent_max_paise, sharing=sorted(set(sharing)), ac=ac, attached_bath=attached_bath,
        food=food, veg_only=veg_only, amenities=sorted(set(amenities)), verified_only=verified_only,
        move_in=move_in, confirmed_within_hours=confirmed_within_hours, dist_from=dist_from, sort=sort)
    result = listings.search(conn, f, cursor=page.cursor, limit=page.limit)
    result["anchor"] = ({"kind": anchor.kind, "name": anchor.name, "name_te": anchor.name_te,
                         "radius_m": anchor.radius_m} if anchor else None)
    result["distance_from"] = ({"name": dist_from.name, "name_te": dist_from.name_te} if dist_from else None)
    return result


@router.get("/listings/cards", response_model=list[ListingCard])
def listing_cards(ids: list[UUID] = Query(max_length=100, description="Property ids, e.g. a shortlist kept on "
                                          "the device before login"),
                  conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """Cards for listed properties, in the order asked (unknown or hidden ones are left out)."""
    cards = listings.cards_by_id(conn, list(dict.fromkeys(ids)))
    return [cards[i] for i in dict.fromkeys(ids) if i in cards and cards[i]["listed"]]


# --- listing page ------------------------------------------------------------------------------

class RoomType(BaseModel):
    sharing: int
    ac: bool
    attached_bath: bool
    rent_paise: int
    deposit_paise: int
    available_beds: int | None = Field(description="Null when availability is not confirmed recently")
    next_available_on: date | None = Field(description="Earliest date a bed on notice becomes available")
    total_beds: int
    floors: list[int] = Field(description="Floors this room type's rooms are on (0 = ground)")
    shares_description: bool = Field(
        description="Another room type here has the same sharing, AC and bathroom at a different rent: show "
                    "`floors` with this one so people can tell them apart")


class ListingPhoto(BaseModel):
    url: str = Field(description="The full photo (1600 px wide)")
    thumb_url: str | None = Field(description="320 px wide copy; null when it does not exist: use url")
    card_url: str | None = Field(description="720 px wide copy; null when it does not exist: use url")
    label: PhotoLabel
    width: int
    height: int


class VerificationCheck(BaseModel):
    kind: Literal["police_registration", "trade_licence", "fssai", "fire_noc", "building_approval",
                  "labour_licence"]
    valid_until: date | None


class CctvCheck(BaseModel):
    checked_at: datetime
    cameras_total: int
    cameras_working: int


class VerificationState(BaseModel):
    kind: Literal["police_registration", "trade_licence", "fssai", "fire_noc", "building_approval"]
    status: Literal["valid", "expiring", "expired", "unverified", "missing"] = Field(
        description="expired: shown as Renewal pending; unverified/missing: not checked yet")
    valid_until: date | None


class Verification(BaseModel):
    checks: list[VerificationCheck] = Field(description="Verified, unexpired documents only")
    all_checks: list[VerificationState] = Field(
        default_factory=list, description="Every required check with its state (food licence only with meals)")
    checked_at: datetime | None = Field(default=None, description="When NivasGo last checked a document or CCTV")
    cctv: CctvCheck | None
    residents_police_verified: bool = Field(
        description="Every current resident's police verification is done (needed for the Safe Stay badge). "
                    "True when nobody lives there yet. A yes/no only: no counts or names")


class ApproxLocation(BaseModel):
    lat: float = Field(description="Centre of a circle that contains the property; NOT its location")
    lng: float
    radius_m: int


class NearbyPlace(BaseModel):
    name: str
    name_te: str | None
    kind: Literal["office", "college", "transit", "hospital", "area"]
    distance_m: int = Field(description="Approximate, rounded to 100 m")


class MealDay(BaseModel):
    breakfast: str | None = Field(default=None, max_length=80)
    lunch: str | None = Field(default=None, max_length=80)
    dinner: str | None = Field(default=None, max_length=80)


class ReviewSummary(BaseModel):
    rating: float = Field(description="Bayesian average (pulled towards the platform mean when reviews are few)")
    average: float
    count: int
    safety: float
    cleanliness: float
    food: float | None
    owner_warden: float
    value: float
    deposit_refund_percent: int | None = Field(description="Movers-out who got the deposit back in full (3+ answers)")


class Electricity(BaseModel):
    terms: Literal["included", "metered", "fixed"]
    fixed_paise: int | None = Field(description="'fixed': the amount a month")
    unit_paise: int | None = Field(description="'metered': the rate per unit (kWh), when the owner gave it")


class ListingDetail(BaseModel):
    id: UUID
    slug: str
    name: str
    kind: PropertyKind
    gender_policy: GenderPolicy
    description: str | None
    locality_slug: str
    locality: str
    locality_te: str | None
    city_slug: str
    city: str
    city_te: str
    state: str
    food_included: bool
    veg_only: bool
    meals: list[Literal["breakfast", "lunch", "dinner"]]
    food_menu: dict[Literal["mon", "tue", "wed", "thu", "fri", "sat", "sun"], MealDay] | None
    amenities: list[str]
    house_rules: list[str]
    gate_closes_at: time | None
    visitors_until: time | None
    notice_days: int
    operating_since: int | None
    rent_includes: list[str]
    payee_name: str = Field(description="Who receives the money: the owner's legal name, else its name")
    manager_name: str = Field(description="Display name chosen by the owner, or the operator's name")
    last_verified_at: datetime | None
    fresh: bool = Field(description="Availability confirmed within the freshness window")
    verified: bool
    available_beds: int
    rent_from_paise: int | None
    rooms: list[RoomType]
    photos: list[ListingPhoto]
    verification: Verification
    approx_location: ApproxLocation
    nearby: list[NearbyPlace]
    reviews: ReviewSummary | None = Field(default=None, description="Published reviews; null when none")
    reply_minutes: int | None = Field(default=None, description="Median time to the owner's first reply to a "
                                                                "request, last 90 days (3+ requests)")
    updated_at: datetime
    booking_amount_paise: int = Field(description="Paid only after the owner accepts a request to book")
    video_visits: bool
    transit: list[TransitPoint] = Field(description="The two nearest transit points within 3 km")
    safety_score: float | None = Field(description="Residents' average safety rating (1-5); null under 3 reviews")
    availability_updated_at: datetime | None
    food_veg: bool
    food_nonveg: bool
    electricity: Electricity
    warden_on_site: bool
    visitors_from: time | None


@router.get("/listings/{slug}", response_model=ListingDetail)
def get_listing(slug: str, conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """One listing by slug. Stale listings are still returned (fresh = false, availability hidden)."""
    return listings.listing_detail(conn, slug)


# --- help centre -------------------------------------------------------------------------------

class HelpFeedbackIn(BaseModel):
    slug: str = Field(pattern=r"^[a-z0-9-]{2,60}$", description="The help article")
    helpful: bool
    language: Language = "en"


class HelpFeedbackOut(BaseModel):
    recorded: bool


@router.post("/help-feedback", response_model=HelpFeedbackOut, status_code=201)
def record_help_feedback(body: HelpFeedbackIn,
                         conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """'Was this helpful?' on a help article. Stores the article, the answer and the language only (no
    personal data, not even an IP). At most 300 answers an hour per article, which bounds storage; the page
    also remembers in the browser that it was answered. (Answers come through the web server, so a per-IP
    limit would count every visitor as one.)"""
    ratelimit.hit(conn, "help_feedback", body.slug, (300, 3600))
    conn.execute("INSERT INTO help_feedback (slug, helpful, language) VALUES (%s, %s, %s)",
                 (body.slug, body.helpful, body.language))
    return {"recorded": True}


# --- sitemap -----------------------------------------------------------------------------------

class SitemapLocality(BaseModel):
    city_slug: str
    slug: str
    listings: int
    genders: list[GenderPolicy] = Field(description="Gender policies with at least one listing")


class SitemapListing(BaseModel):
    slug: str
    updated_at: datetime


class SitemapData(BaseModel):
    cities: list[str]
    localities: list[SitemapLocality]
    listings: list[SitemapListing]


@router.get("/sitemap", response_model=SitemapData)
def sitemap_data(conn: psycopg.Connection = Depends(get_conn, scope="function")):
    """What the web sitemap lists: active cities, localities with fresh listings, fresh listings."""
    fresh = {"fresh": settings.vacancy_fresh_days}
    listed = conn.execute(
        """SELECT p.slug, greatest(p.updated_at, pv.last_verified_at) AS updated_at, l.city_slug,
                  l.slug AS locality_slug, p.gender_policy::text AS gender
           FROM properties p JOIN localities l ON l.id = p.locality_id
           JOIN property_vacancy pv ON pv.property_id = p.id
           WHERE p.listed AND pv.last_verified_at > now() - make_interval(days => %(fresh)s)
           ORDER BY p.slug""", fresh).fetchall()
    by_locality: dict[tuple[str, str], dict] = {}
    for r in listed:
        loc = by_locality.setdefault((r["city_slug"], r["locality_slug"]),
                                     {"city_slug": r["city_slug"], "slug": r["locality_slug"], "listings": 0,
                                      "genders": set()})
        loc["listings"] += 1
        loc["genders"].add(r["gender"])
    cities = [r["slug"] for r in conn.execute("SELECT slug FROM cities WHERE active ORDER BY slug")]
    return {
        "cities": cities,
        "localities": [v | {"genders": sorted(v["genders"])} for v in by_locality.values()],
        "listings": [{"slug": r["slug"], "updated_at": r["updated_at"]} for r in listed],
    }
