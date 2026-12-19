import type { Place } from "@nivasgo/api-client";

/** What a suggestion is, for its label and icon: an area, a listing, a provider place or a landmark's kind. */
export function placeKind(p: Pick<Place, "kind" | "landmark_kind">): string {
  return p.kind === "landmark" ? (p.landmark_kind ?? "office") : p.kind;
}

const AREA_LIKE = new Set(["locality", "area", "place", "listing"]);

/** Whether a row is a college, office or transit stop (they sit under their own heading). */
export const isSpot = (p: Pick<Place, "kind" | "landmark_kind">): boolean =>
  p.kind === "landmark" && !AREA_LIKE.has(placeKind(p)) && p.landmark_kind !== "area";

/** Splits a name around the letters typed, so the typed part can be bold: [before, typed, after]. */
export function splitTyped(text: string, q: string): [string, string, string] {
  const needle = q.trim().toLowerCase();
  const at = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (at < 0) return [text, "", ""];
  return [text.slice(0, at), text.slice(at, at + needle.length), text.slice(at + needle.length)];
}
