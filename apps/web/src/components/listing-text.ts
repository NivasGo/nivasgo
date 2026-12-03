import type { ListingCard } from "@nivasgo/api-client";
import {
  formatClock,
  formatDistance,
  listText,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";

/** "2 & 3 sharing" · "Single room" · "Single room · 2 sharing". */
export function sharingText(locale: Locale, options: number[]): string {
  const shared = options.filter((n) => n > 1).map(String);
  const parts = [
    ...(options.includes(1) ? [t(locale, "sharing.single")] : []),
    ...(shared.length ? [t(locale, "sharing.n", { n: listText(locale, shared) })] : []),
  ];
  return parts.join(" · ");
}

export function acText(locale: Locale, card: Pick<ListingCard, "has_ac" | "has_non_ac">): string {
  if (card.has_ac && card.has_non_ac) return t(locale, "room.acAndNonAc");
  return card.has_ac ? t(locale, "room.ac") : t(locale, "room.nonAc");
}

export function foodText(
  locale: Locale,
  card: Pick<ListingCard, "food_included" | "veg_only">,
): string {
  if (!card.food_included) return t(locale, "card.noFood");
  return card.veg_only ? t(locale, "card.vegFood") : t(locale, "card.foodIncluded");
}

export function amenityLabel(locale: Locale, code: string): string {
  return t(locale, `amenity.${code}` as MessageKey);
}

export function localityName(
  locale: Locale,
  item: { locality: string; locality_te?: string | null },
): string {
  return locale === "te" && item.locality_te ? item.locality_te : item.locality;
}

export function cityName(locale: Locale, item: { city: string; city_te?: string | null }): string {
  return locale === "te" && item.city_te ? item.city_te : item.city;
}

type Transit = NonNullable<ListingCard["transit"]>;

/** "300 m from Ameerpet Metro" (approximate: measured from the public, fuzzed point). */
export function transitText(locale: Locale, transit: Transit): string {
  const place = locale === "te" && transit.name_te ? transit.name_te : transit.name;
  return t(locale, "card.transit", { distance: formatDistance(locale, transit.distance_m), place });
}

/** The card's one-line facts: "3 meals · AC · gate 11 PM" (only what the listing says). */
export function factsLine(
  locale: Locale,
  card: Pick<ListingCard, "meals" | "has_ac" | "has_non_ac" | "gate_closes_at">,
): string {
  return [
    card.meals.length ? t(locale, "card.mealsN", { n: card.meals.length }) : null,
    card.has_ac && !card.has_non_ac
      ? t(locale, "card.ac")
      : card.has_ac
        ? `${t(locale, "card.ac")} / ${t(locale, "card.nonAc")}`
        : t(locale, "card.nonAc"),
    card.gate_closes_at ? t(locale, "card.gate", { time: formatClock(card.gate_closes_at) }) : null,
  ]
    .filter(Boolean)
    .join(" · ");
}
