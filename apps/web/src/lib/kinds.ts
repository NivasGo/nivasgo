import type { ListingCard } from "@nivasgo/api-client";

/** The kinds of place NivasGo lists (API: property_types table; GET /v1/public/property-types). */
export type Kind = ListingCard["kind"];
export const KINDS: readonly Kind[] = ["pg", "hostel", "coliving", "student_housing"];

/** Indexable type pages: /pgs/hyderabad, /hostels/hyderabad, /co-living/…, /student-housing/…; /places/… is all. */
export const KIND_PATH: Record<Kind, string> = {
  pg: "pgs",
  hostel: "hostels",
  coliving: "co-living",
  student_housing: "student-housing",
};
export const ALL_PLACES_PATH = "places";

export function isKind(value: string | undefined): value is Kind {
  return !!value && (KINDS as readonly string[]).includes(value);
}
