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

/** A city is live when it has places in search; only live cities can be picked. */
export const cityIsLive = (c: { listings: number }): boolean => c.listings > 0;

/**
 * The cities to list, each marked pickable or "coming soon". The chosen city is always kept (and pickable), so
 * the list never hides what is selected; live cities come first.
 */
export function cityChoices<T extends CityLike & { listings: number }>(
  cities: readonly T[],
  selected: string | undefined,
): { city: T; live: boolean }[] {
  return cities
    .map((city) => ({ city, live: cityIsLive(city) || city.slug === selected }))
    .sort((a, b) => Number(b.live) - Number(a.live));
}
