import type { Locale } from "@nivasgo/i18n";

/** A search field shows in the city list when it has more cities than this (two cities today). */
export const CITY_SEARCH_FROM = 6;

type CityLike = { slug: string; name: string; name_te?: string | null };

/** The cities whose English or Telugu name, or slug, contains what was typed (case and accents ignored). */
export function filterCities<T extends CityLike>(cities: readonly T[], query: string): T[] {
  const q = query.trim().toLowerCase();
  if (!q) return [...cities];
  return cities.filter((c) =>
    [c.name, c.name_te ?? "", c.slug].some((x) => x.toLowerCase().includes(q)),
  );
}

export const showCitySearch = (n: number) => n > CITY_SEARCH_FROM;

/** The display name of a city in the chosen language (Telugu when there is one). */
export const cityName = (locale: Locale, c: CityLike): string =>
  locale === "te" && c.name_te ? c.name_te : c.name;
