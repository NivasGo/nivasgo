/**
 * Search filters for the app, the same mapping as the web (apps/web/src/lib/search.ts): route params (strings,
 * rupees) to the API's search query (integer paise), and back. Pure, unit-tested (test/search-core.test.ts).
 */
import type { SearchListingsData } from "@nivasgo/api-client";
import { formatPaise, t, type Locale } from "@nivasgo/i18n";

export type SearchQuery = SearchListingsData["query"];
export type Kind = "pg" | "hostel" | "coliving" | "student_housing";
export const KINDS: Kind[] = ["pg", "hostel", "coliving", "student_housing"];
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
/** Rent per bed per month in rupees; either end may be open. `{}` is "Any budget". */
export type Budget = { min?: number; max?: number };

/** The budget choices (rupees a month), as on the web's home search and filter chips. */
export const BUDGETS: Budget[] = [
  { max: 6000 },
  { min: 6000, max: 9000 },
  { min: 9000, max: 12000 },
  { min: 12000 },
];

/** Route params as expo-router gives them: every value a string (lists comma-separated). */
export type Params = Partial<Record<string, string | string[]>>;

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);
const list = (v: string | string[] | undefined) =>
  (Array.isArray(v) ? v.join(",") : (v ?? "")).split(",").filter(Boolean);
const num = (v: string | undefined) => {
  if (v === undefined || v.trim() === "") return undefined;
  const n = Number(v);
  return Number.isFinite(n) ? n : undefined;
};
const slug = (v: string | undefined) => (v && /^[a-z0-9-]{1,80}$/.test(v) ? v : undefined);
const flag = (v: string | undefined) => v === "1" || v === "true";
const SORTS = ["relevance", "rent", "distance", "updated", "rating", "newest"] as const;

/** Route params -> API query. Unknown or malformed values are dropped, never sent. */
export function toApiQuery(params: Params, fallbackCity: string): SearchQuery {
  const rentMin = num(one(params.rent_min));
  const rentMax = num(one(params.rent_max));
  const gender = one(params.gender);
  const kind = one(params.kind);
  const food = one(params.food);
  const sort = one(params.sort);
  const fromLat = num(one(params.from_lat));
  const fromLng = num(one(params.from_lng));
  const fromPoint = fromLat !== undefined && fromLng !== undefined;
  const query: SearchQuery = {
    city: slug(one(params.city)) ?? fallbackCity,
    locality: slug(one(params.locality)),
    landmark: slug(one(params.landmark)),
    from_locality: slug(one(params.from_locality)),
    from_landmark: slug(one(params.from_landmark)),
    // A provider place is sent as a point rounded to 3 decimals (~100 m), as the web does.
    from_lat: fromPoint ? Math.round(fromLat * 1000) / 1000 : undefined,
    from_lng: fromPoint ? Math.round(fromLng * 1000) / 1000 : undefined,
    from_name: fromPoint ? one(params.from_name)?.slice(0, 80) || undefined : undefined,
    q: one(params.q)?.slice(0, 80) || undefined,
    gender: gender === "girls" || gender === "boys" || gender === "coed" ? gender : undefined,
    kind: (KINDS as string[]).includes(kind ?? "") ? (kind as Kind) : undefined,
    rent_min_paise: rentMin !== undefined && rentMin >= 0 ? Math.round(rentMin) * 100 : undefined,
    rent_max_paise: rentMax !== undefined && rentMax > 0 ? Math.round(rentMax) * 100 : undefined,
    sharing: list(params.sharing)
      .map(Number)
      .filter((n) => Number.isInteger(n) && n >= 1 && n <= 4),
    ac: flag(one(params.ac)) || undefined,
    attached_bath: flag(one(params.bath)) || undefined,
    food: food === "included" || food === "not_included" ? food : undefined,
    veg_only: flag(one(params.veg)) || undefined,
    amenities: list(params.amenities).filter((a) =>
      (AMENITY_FILTERS as readonly string[]).includes(a),
    ) as SearchQuery["amenities"],
    verified_only: flag(one(params.verified)) || undefined,
    move_in: /^\d{4}-\d{2}-\d{2}$/.test(one(params.move_in) ?? "")
      ? one(params.move_in)
      : undefined,
    sort: (SORTS as readonly string[]).includes(sort ?? "")
      ? (sort as (typeof SORTS)[number])
      : undefined,
    limit: 20,
  };
  if (query.sort === "distance" && !query.locality && !query.landmark && !hasDistanceFrom(query))
    query.sort = undefined; // distance needs a point; fall back instead of an error
  return query;
}

/** Whether a "Distance from" place is set. */
export function hasDistanceFrom(q: Partial<SearchQuery>): boolean {
  return !!(q.from_locality || q.from_landmark || q.from_lat !== undefined);
}

/** API query -> route params (the inverse of toApiQuery; empty values left out). */
export function toParams(q: Partial<SearchQuery>): Record<string, string> {
  const out: Record<string, string> = {};
  const set = (k: string, v: unknown) => {
    if (v === undefined || v === null || v === "" || v === false) return;
    if (Array.isArray(v)) {
      if (v.length) out[k] = v.join(",");
    } else out[k] = v === true ? "1" : String(v);
  };
  set("city", q.city);
  set("locality", q.locality);
  set("landmark", q.landmark);
  set("from_locality", q.from_locality);
  set("from_landmark", q.from_landmark);
  set("from_lat", q.from_lat);
  set("from_lng", q.from_lng);
  set("from_name", q.from_name);
  set("q", q.q);
  set("gender", q.gender);
  set("kind", q.kind);
  set("rent_min", q.rent_min_paise != null ? q.rent_min_paise / 100 : undefined);
  set("rent_max", q.rent_max_paise != null ? q.rent_max_paise / 100 : undefined);
  set("sharing", q.sharing);
  set("ac", q.ac);
  set("bath", q.attached_bath);
  set("food", q.food);
  set("veg", q.veg_only);
  set("amenities", q.amenities);
  set("verified", q.verified_only);
  set("move_in", q.move_in);
  set("sort", q.sort);
  return out;
}

/** Every route param the search screen reads, set to "" so router.setParams clears what `next` leaves out. */
export const PARAM_KEYS = Object.keys(
  toParams({
    city: "x",
    locality: "x",
    landmark: "x",
    from_locality: "x",
    from_landmark: "x",
    from_lat: 1,
    from_lng: 1,
    from_name: "x",
    q: "x",
    gender: "girls",
    kind: "pg",
    rent_min_paise: 1,
    rent_max_paise: 1,
    sharing: [1],
    ac: true,
    attached_bath: true,
    food: "included",
    veg_only: true,
    amenities: ["wifi"],
    verified_only: true,
    move_in: "2026-01-01",
    sort: "rent",
  }),
);

/** Params for router.setParams: the new query, with every other known param cleared. */
export function replaceParams(q: Partial<SearchQuery>): Record<string, string> {
  return { ...Object.fromEntries(PARAM_KEYS.map((k) => [k, ""])), ...toParams(q) };
}

/** Filters counted on the "More filters" button (the chips show their own). */
export function moreFilterCount(q: Partial<SearchQuery>): number {
  return (q.verified_only ? 1 : 0) + (q.amenities?.length ?? 0);
}

/** How many filters are set, for the collapsed "Filters · N" button (type, who, budget, room, food, move in, more). */
export function activeFilterCount(q: Partial<SearchQuery>): number {
  const room = (q.sharing?.length ?? 0) + (q.ac ? 1 : 0) + (q.attached_bath ? 1 : 0) > 0;
  const budget = !isAnyBudget(queryBudget(q));
  const food = !!(q.food || q.veg_only);
  return (
    [!!q.kind, !!q.gender, budget, room, food, !!q.move_in].filter(Boolean).length +
    moreFilterCount(q)
  );
}

/** The preset chip a budget is, or -1 (a custom range, or "Any budget"). */
export function budgetIndex(b: Budget): number {
  return BUDGETS.findIndex((x) => x.min === b.min && x.max === b.max);
}

export const isAnyBudget = (b: Budget): boolean => b.min === undefined && b.max === undefined;

/** A range the user typed: set, and not one of the chips. */
export const isCustomBudget = (b: Budget): boolean => !isAnyBudget(b) && budgetIndex(b) < 0;

/** The query's paise as a budget in rupees. */
export function queryBudget(q: Partial<SearchQuery>): Budget {
  const out: Budget = {};
  if (q.rent_min_paise != null) out.min = q.rent_min_paise / 100;
  if (q.rent_max_paise != null) out.max = q.rent_max_paise / 100;
  return out;
}

/** A budget as the query's paise; both keys are always there, so spreading it clears the old ones. */
export function budgetQuery(b: Budget): Pick<SearchQuery, "rent_min_paise" | "rent_max_paise"> {
  return {
    rent_min_paise: b.min !== undefined ? b.min * 100 : undefined,
    rent_max_paise: b.max !== undefined ? b.max * 100 : undefined,
  };
}

/** "Under ₹6,000", "₹6,000 – ₹9,000", "Above ₹12,000" or "Any budget" (as the web). */
export function budgetLabel(locale: Locale, b: Budget): string {
  const rupees = (r: number) => formatPaise(r * 100);
  if (isAnyBudget(b)) return t(locale, "budget.any");
  if (b.min !== undefined && b.max !== undefined)
    return t(locale, "budget.range", { min: rupees(b.min), max: rupees(b.max) });
  if (b.max !== undefined) return t(locale, "budget.under", { max: rupees(b.max) });
  return t(locale, "budget.over", { min: rupees(b.min ?? 0) });
}

/** What a custom Min / Max field keeps: digits only, at most six (as the web). */
export const rupeeDigits = (s: string): string => s.replace(/\D/g, "").slice(0, 6);

/** The custom fields when the sheet opens: filled only for a custom range, so a chip clears them. */
export function customDraft(b: Budget): { min: string; max: string } {
  const custom = isCustomBudget(b);
  return {
    min: custom && b.min !== undefined ? String(b.min) : "",
    max: custom && b.max !== undefined ? String(b.max) : "",
  };
}

/** The typed Min / Max, with the web's rules: max above 0, min below max, either end may be left empty. */
export function parseCustomBudget(minText: string, maxText: string) {
  const min = rupeeDigits(minText) ? Number(rupeeDigits(minText)) : undefined;
  const max = rupeeDigits(maxText) ? Number(rupeeDigits(maxText)) : undefined;
  const invalid =
    (max !== undefined && max <= 0) || (min !== undefined && max !== undefined && min >= max);
  const budget: Budget = {};
  if (min !== undefined) budget.min = min;
  if (max !== undefined) budget.max = max;
  return { budget, invalid, canApply: !invalid && !isAnyBudget(budget) };
}

export type LocalityPoint = { slug: string; lat: number; lng: number };

/**
 * "Use my location": the nearest public locality centre within 25 km (haversine), else null. Runs on the phone,
 * as the web's "Near me" runs in the browser: the device's position never leaves the device; only the chosen
 * locality's slug goes into the search.
 */
export function nearestLocality<T extends LocalityPoint>(
  all: T[],
  lat: number,
  lng: number,
): T | null {
  const rad = (d: number) => (d * Math.PI) / 180;
  let best: T | null = null;
  let bestKm = 25;
  for (const l of all) {
    const a =
      Math.sin(rad(l.lat - lat) / 2) ** 2 +
      Math.cos(rad(lat)) * Math.cos(rad(l.lat)) * Math.sin(rad(l.lng - lng) / 2) ** 2;
    const km = 12742 * Math.asin(Math.sqrt(a));
    if (km < bestKm) {
      bestKm = km;
      best = l;
    }
  }
  return best;
}

/** YYYY-MM-DD in IST, `days` from `now` (move-in choices). */
export function istDatePlus(now: Date, days: number): string {
  const d = new Date(now.getTime() + days * 86_400_000);
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
}

const DAY_KEYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
export type DayKey = (typeof DAY_KEYS)[number];

/** Today's menu key in IST ("mon"…"sun"). */
export function istDayKey(now: Date): DayKey {
  const name = new Intl.DateTimeFormat("en-US", { timeZone: "Asia/Kolkata", weekday: "short" })
    .format(now)
    .toLowerCase()
    .slice(0, 3);
  return (DAY_KEYS as readonly string[]).includes(name) ? (name as DayKey) : "mon";
}

/** The menu days to show: today first, then the next days that have a menu, at most `n` (web: 4). */
export function menuDays(
  menu: Partial<Record<DayKey, unknown>> | null | undefined,
  today: DayKey,
  n = 4,
): { shown: DayKey[]; all: DayKey[] } {
  const all = DAY_KEYS.filter((d) => menu?.[d]);
  const start = Math.max(0, all.indexOf(today));
  return { shown: [...all.slice(start), ...all.slice(0, start)].slice(0, n), all };
}

/** A room type confirmed full: it offers "Notify me", never "Select", and the sticky bar never shows it. */
export const isFullRoom = (r: { available_beds?: number | null }, fresh = true): boolean =>
  fresh && r.available_beds === 0;

/**
 * The room the listing opens on: the first room type (in the listing's order) with a bed available, else the
 * first that isn't confirmed full, else the first.
 */
export function firstOpenRoom(rooms: { available_beds?: number | null }[], fresh = true): number {
  const open = rooms.findIndex((r) => fresh && (r.available_beds ?? 0) > 0);
  if (open >= 0) return open;
  return Math.max(
    0,
    rooms.findIndex((r) => !isFullRoom(r, fresh)),
  );
}

/** A room type's key in links (the request screen preselects it), as on the web: sharing-ac-bath-rent. */
export const roomKey = (r: {
  sharing: number;
  ac: boolean;
  attached_bath: boolean;
  rent_paise: number;
}) => `${r.sharing}-${r.ac ? 1 : 0}-${r.attached_bath ? 1 : 0}-${r.rent_paise}`;

/** Days since availability was updated, counted in calendar days (web listing page: "Beds updated today"). */
export function daysSince(iso: string | null | undefined, now: Date): number | null {
  if (!iso) return null;
  const day = (d: Date) => Date.parse(d.toISOString().slice(0, 10));
  return Math.max(0, Math.round((day(now) - day(new Date(iso))) / 86_400_000));
}
