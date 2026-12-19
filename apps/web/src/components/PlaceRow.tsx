import type { Place } from "@nivasgo/api-client";
import { t, type Locale, type MessageKey } from "@nivasgo/i18n";

/** Name for the person's language (Telugu when we have it). */
export const placeName = (locale: Locale, p: Place) =>
  locale === "te" && p.name_te ? p.name_te : p.name;

/** What a suggestion is, for its label and icon: an area, a listing, a provider place or a landmark's kind. */
export function placeKind(p: Place): string {
  return p.kind === "landmark" ? (p.landmark_kind ?? "office") : p.kind;
}

const PIN =
  "M12 21s7-6.2 7-12a7 7 0 0 0-14 0c0 5.8 7 12 7 12zM12 6.5a2.5 2.5 0 1 1 0 5 2.5 2.5 0 0 1 0-5z";
const ICONS: Record<string, string> = {
  locality: PIN,
  area: PIN,
  place: PIN,
  listing: "M4 20V10l8-6 8 6v10M10 20v-6h4v6",
  college: "M3 9l9-5 9 5-9 5zM7 11v5c3 2 7 2 10 0v-5",
  office: "M5 3h14v18H5zM9 7h2M13 7h2M9 11h2M13 11h2M10 21v-4h4v4",
  metro:
    "M7 3h10a2 2 0 0 1 2 2v10a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2zM5 11h14M8 21l2-3M16 21l-2-3",
  railway:
    "M7 3h10a2 2 0 0 1 2 2v10a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2zM5 11h14M8 21l2-3M16 21l-2-3",
  bus: "M5 4h14a1 1 0 0 1 1 1v11H4V5a1 1 0 0 1 1-1zM4 11h16M7 16v3M17 16v3",
  hospital: "M5 3h14v18H5zM12 8v6M9 11h6",
};
const AREA_LIKE = new Set(["locality", "area", "place", "listing"]);

/** The letters the person typed, in bold, wherever they first appear in the name. */
function Typed({ text, q }: { text: string; q: string }) {
  const needle = q.trim().toLowerCase();
  const at = needle ? text.toLowerCase().indexOf(needle) : -1;
  if (at < 0) return <>{text}</>;
  return (
    <>
      {text.slice(0, at)}
      <b className="font-semibold">{text.slice(at, at + needle.length)}</b>
      {text.slice(at + needle.length)}
    </>
  );
}

/** Whether a row is a college, office or transit stop (they sit under their own heading). */
export const isSpot = (p: Place) =>
  p.kind === "landmark" && !AREA_LIKE.has(placeKind(p)) && p.landmark_kind !== "area";

/**
 * One suggestion: an icon, the full name (it wraps, never cut off) with the typed letters in bold, and under it the
 * type, the city and the count of places ("Area · Hyderabad · 18 places"). 44px or taller.
 */
export function PlaceRow({
  place,
  locale,
  q = "",
  id,
  active = false,
  onPick,
}: {
  place: Place;
  locale: Locale;
  q?: string;
  id?: string;
  active?: boolean;
  onPick: (p: Place) => void;
}) {
  const kind = placeKind(place);
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const meta: string[] = [tr(`where.kind.${kind}` as MessageKey)];
  if (place.secondary) meta.push(place.secondary);
  if (place.places != null)
    meta.push(
      tr(place.kind === "landmark" ? "where.within" : "where.places", { count: place.places }),
    );
  return (
    <li
      id={id}
      role="option"
      aria-selected={active}
      data-kind={kind}
      onMouseDown={(e) => {
        e.preventDefault();
        onPick(place);
      }}
      className={`flex min-h-12 cursor-pointer items-start gap-3 px-4 py-2 hover:bg-surface-subtle ${
        active ? "bg-surface-subtle" : ""
      }`}
    >
      <svg
        width="20"
        height="20"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        strokeLinejoin="round"
        className={`mt-0.5 shrink-0 ${AREA_LIKE.has(kind) && kind !== "listing" ? "text-accent-text" : "text-ink"}`}
      >
        <path d={ICONS[kind] ?? PIN} />
      </svg>
      <span className="flex min-w-0 flex-col">
        <span className="break-words text-value text-ink">
          <Typed text={placeName(locale, place)} q={q} />
        </span>
        <span className="break-words text-small text-ink-muted">{meta.join(" · ")}</span>
      </span>
    </li>
  );
}
