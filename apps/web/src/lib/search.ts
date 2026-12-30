/**
 * One mapping between page URLs and the API's search query, shared by server pages and the
 * client filter form. URLs use rupees (readable, shareable); the API takes integer paise.
 */
import { isKind } from "@/lib/kinds";
import type { SearchListingsData } from "@nivasgo/api-client";
import { isMoveInPeriod, istToday, moveInSearchDate } from "@nivasgo/i18n";

export type SearchQuery = SearchListingsData["query"];
export type Audience = "girls" | "boys" | "coed";
export type Sort = NonNullable<SearchQuery["sort"]>;

export const AMENITY_FILTERS = [
  "wifi",
  "washing_machine",
  "power_backup",
  "two_wheeler_parking",
  "housekeeping",
  "ro_water",
  "hot_water",
  "cctv",
  "gym",
  "lift",
] as const;

export const BUDGETS: { min?: number; max?: number }[] = [
  { max: 6000 },
  { min: 6000, max: 9000 },
  { min: 9000, max: 12000 },
  { min: 12000 },
];

type Params = Record<string, string | string[] | undefined>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const many = (v: string | string[] | undefined) =>
  v === undefined ? [] : Array.isArray(v) ? v : [v];
const num = (v: string | undefined) => {
  if (v === undefined || v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const slug = (v: string | undefined) => (v && /^[a-z0-9-]{1,80}$/.test(v) ? v : undefined);
const flag = (v: string | undefined) => v === "1" || v === "true";
const moveInValue = (v: string | undefined) =>
  v && (isMoveInPeriod(v) || /^\d{4}-\d{2}-\d{2}$/.test(v)) ? v : undefined;

/** The query as the API takes it: a move-in period becomes its last day (IST), "available by the end of it". */
export function apiQuery(q: SearchQuery): SearchQuery {
  return q.move_in ? { ...q, move_in: moveInSearchDate(q.move_in, istToday()) } : q;
}

/** Page URL params -> API query. Unknown or malformed values are dropped, never sent. */
export function toApiQuery(params: Params, fixed: Partial<SearchQuery> = {}): SearchQuery {
  const rentMin = num(one(params.rent_min));
  const rentMax = num(one(params.rent_max));
  const gender = one(params.gender);
  const kind = one(params.kind);
  const food = one(params.food);
  const sort = one(params.sort);
  const lat = num(one(params.lat));
  const lng = num(one(params.lng));
  // "Distance from": a place slug, or a point rounded to 3 decimals (~100 m) with its display name.
  const fromLat = num(one(params.from_lat));
  const fromLng = num(one(params.from_lng));
  const fromPoint = fromLat !== undefined && fromLng !== undefined;
  const query: SearchQuery = {
    city: slug(one(params.city)) ?? "hyderabad",
    locality: slug(one(params.locality)),
    landmark: slug(one(params.landmark)),
    lat: lat !== undefined && lng !== undefined ? lat : undefined,
    lng: lat !== undefined && lng !== undefined ? lng : undefined,
    radius_km: num(one(params.radius_km)),
    from_locality: slug(one(params.from_locality)),
    from_landmark: slug(one(params.from_landmark)),
    from_lat: fromPoint ? Math.round(fromLat * 1000) / 1000 : undefined,
    from_lng: fromPoint ? Math.round(fromLng * 1000) / 1000 : undefined,
    from_name: fromPoint ? one(params.from_name)?.slice(0, 80) || undefined : undefined,
    q: one(params.q)?.slice(0, 80) || undefined,
    gender: gender === "girls" || gender === "boys" || gender === "coed" ? gender : undefined,
    kind: isKind(kind) ? kind : undefined,
    rent_min_paise: rentMin !== undefined && rentMin >= 0 ? Math.round(rentMin) * 100 : undefined,
    rent_max_paise: rentMax !== undefined && rentMax > 0 ? Math.round(rentMax) * 100 : undefined,
    sharing: many(params.sharing)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 4),
    ac: flag(one(params.ac)) || undefined,
    attached_bath: flag(one(params.bath)) || undefined,
    food: food === "included" || food === "not_included" ? food : undefined,
    veg_only: flag(one(params.veg)) || undefined,
    amenities: many(params.amenities).filter((a): a is (typeof AMENITY_FILTERS)[number] =>
      (AMENITY_FILTERS as readonly string[]).includes(a),
    ) as SearchQuery["amenities"],
    verified_only: flag(one(params.verified)) || undefined,
    // A day, or a period ("this-week") kept as such in URLs; apiQuery() turns it into a day.
    move_in: moveInValue(one(params.move_in)),
    sort:
      sort === "rent" ||
      sort === "distance" ||
      sort === "updated" ||
      sort === "relevance" ||
      sort === "rating" ||
      sort === "newest"
        ? sort
        : undefined,
    cursor: one(params.cursor) || undefined,
    limit: 20,
    ...fixed,
  };
  if (
    query.sort === "distance" &&
    !query.locality &&
    !query.landmark &&
    query.lat === undefined &&
    !hasDistanceFrom(query)
  ) {
    query.sort = undefined; // distance needs a point; fall back instead of an error page
  }
  return query;
}

/** Whether a "Distance from" place is set. */
export function hasDistanceFrom(q: Partial<SearchQuery>): boolean {
  return !!(q.from_locality || q.from_landmark || q.from_lat !== undefined);
}

/** API query (+ display extras) -> /search URL. */
export function searchHref(
  q: Partial<SearchQuery> & { near?: string; view?: "map" },
  overrides: Record<string, string | number | boolean | string[] | number[] | undefined> = {},
): string {
  const u = new URLSearchParams();
  const set = (k: string, v: unknown) => {
    if (v === undefined || v === null || v === "" || v === false) return;
    if (Array.isArray(v)) v.forEach((x) => u.append(k, String(x)));
    else u.set(k, v === true ? "1" : String(v));
  };
  const all = {
    city: q.city,
    locality: q.locality,
    landmark: q.landmark,
    lat: q.lat,
    lng: q.lng,
    near: q.near,
    radius_km: q.radius_km,
    from_locality: q.from_locality,
    from_landmark: q.from_landmark,
    from_lat: q.from_lat,
    from_lng: q.from_lng,
    from_name: q.from_name,
    q: q.q,
    gender: q.gender,
    kind: q.kind,
    rent_min: q.rent_min_paise != null ? q.rent_min_paise / 100 : undefined,
    rent_max: q.rent_max_paise != null ? q.rent_max_paise / 100 : undefined,
    sharing: q.sharing,
    ac: q.ac,
    bath: q.attached_bath,
    food: q.food,
    veg: q.veg_only,
    amenities: q.amenities,
    verified: q.verified_only,
    move_in: q.move_in,
    sort: q.sort && q.sort !== "relevance" ? q.sort : undefined,
    view: q.view,
    ...overrides,
  };
  for (const [k, v] of Object.entries(all)) set(k, v);
  return `/search?${u.toString()}`;
}

/** How many filters are active (for "Filters · 3"). */
export function activeFilterCount(q: SearchQuery): number {
  return [
    q.gender,
    q.kind,
    q.rent_min_paise,
    q.rent_max_paise,
    q.sharing?.length,
    q.ac,
    q.attached_bath,
    q.food,
    q.veg_only,
    q.amenities?.length,
    q.verified_only,
    q.move_in,
  ].filter((v) => v !== undefined && v !== null && v !== false && v !== 0).length;
}

export const AUDIENCE_SLUGS: Record<string, Audience> = {
  girls: "girls",
  boys: "boys",
  coliving: "coed",
};
