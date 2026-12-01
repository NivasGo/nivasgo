import type { ListingCard } from "@nivasgo/api-client";
import { listText, t, type Locale, type MessageKey } from "@nivasgo/i18n";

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
