/**
 * The words on listing cards and the listing screen, the same as the web's (apps/web/src/components/listing-text.ts
 * and room-text.ts). Pure: i18n only.
 */
import type { ListingCard, RoomType } from "@nivasgo/api-client";
import { floorText, formatDistance, t, type Locale } from "@nivasgo/i18n";

/** "Hostel · Women": the kind of place, then who can stay. */
export function typeWho(locale: Locale, card: Pick<ListingCard, "kind" | "gender_policy">): string {
  return `${t(locale, `kind.${card.kind}`)} · ${t(locale, `who.${card.gender_policy}`)}`;
}

export function acText(locale: Locale, card: Pick<ListingCard, "has_ac" | "has_non_ac">): string {
  if (card.has_ac && card.has_non_ac) return t(locale, "room.acAndNonAc");
  return card.has_ac ? t(locale, "room.ac") : t(locale, "room.nonAc");
}

type Transit = NonNullable<ListingCard["transit"]>;

/** "300 m from Ameerpet Metro" (approximate: measured from the public, fuzzed point). */
export function transitText(locale: Locale, transit: Transit): string {
  const place = locale === "te" && transit.name_te ? transit.name_te : transit.name;
  return t(locale, "card.transit", { distance: formatDistance(locale, transit.distance_m), place });
}

/** "2 sharing · AC · Attached bathroom" (design wording). */
export function roomTypeText(
  locale: Locale,
  r: Pick<RoomType, "sharing" | "ac" | "attached_bath"> &
    Partial<Pick<RoomType, "floors" | "shares_description">>,
): string {
  const sharing =
    r.sharing === 1 ? t(locale, "sharing.single") : t(locale, "sharing.n", { n: r.sharing });
  const ac = r.ac ? t(locale, "room.ac") : t(locale, "room.nonAc");
  const bath = r.attached_bath ? t(locale, "room.attachedBath") : t(locale, "room.commonBath");
  // Two room types that read the same at different rents also say which floor each is on (the API says when).
  const floor = r.shares_description && r.floors?.length ? [floorText(locale, r.floors)] : [];
  return [sharing, ac, bath, ...floor].join(" · ");
}

export const placeName = (
  locale: Locale,
  x: { name: string | null; name_te?: string | null },
): string => (locale === "te" && x.name_te ? x.name_te : (x.name ?? ""));

/** "per bed / month", or "per room / month" for a single room (nobody shares it). */
export const rentUnit = (locale: Locale, sharing: number): string =>
  t(locale, sharing === 1 ? "room.perRoom" : "room.perBed");
