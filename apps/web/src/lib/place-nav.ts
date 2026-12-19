import type { Place } from "@nivasgo/api-client";
import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { locateNearestLocality } from "@/lib/nearest-locality";

type Router = { push: (href: string) => void };
type Extra = Record<string, string | undefined>;

const query = (city: string, extra: Extra, more: Record<string, string | number | undefined>) => {
  const u = new URLSearchParams();
  for (const [k, v] of Object.entries({ city, ...extra, ...more })) {
    if (v !== undefined && v !== "") u.set(k, String(v));
  }
  return u.toString();
};

/**
 * Opens what a suggestion means: a listing, a search around an area or landmark, or a search around a provider
 * place (its point is resolved for this one search, never stored). Returns an error message, or null.
 */
export async function openPlace(
  router: Router,
  place: Place,
  ctx: { city: string; extra?: Extra; locale: Locale },
): Promise<string | null> {
  const { city, extra = {}, locale } = ctx;
  if (place.kind === "listing" && place.slug) router.push(`/listing/${place.slug}`);
  else if (place.kind === "locality" && place.slug)
    router.push(`/search?${query(city, extra, { locality: place.slug })}`);
  else if (place.kind === "landmark" && place.slug)
    router.push(`/search?${query(city, extra, { landmark: place.slug, near: place.name })}`);
  else {
    let point = place.lat != null && place.lng != null ? { lat: place.lat, lng: place.lng } : null;
    if (!point && place.ref) {
      const r = await fetch(`/api/places/resolve?ref=${encodeURIComponent(place.ref)}`);
      point = r.ok ? ((await r.json()) as { lat: number; lng: number }) : null;
    }
    if (!point) return errorMessage(locale, "place_not_found");
    router.push(
      `/search?${query(city, extra, { lat: point.lat, lng: point.lng, near: place.name })}`,
    );
  }
  return null;
}

/** Search text with no suggestion picked. */
export function searchText(router: Router, text: string, ctx: { city: string; extra?: Extra }) {
  const q = text.trim();
  router.push(`/search?${query(ctx.city, ctx.extra ?? {}, { q: q || undefined })}`);
}

/**
 * "Near me": the device location never leaves the browser; we search around the nearest public locality.
 * Returns an error message, or null when the search was opened.
 */
export async function openNearMe(router: Router, locale: Locale): Promise<string | null> {
  const nearest = await locateNearestLocality();
  if (!nearest) return t(locale, "search.locationDenied");
  document.cookie = `nivasgo-city=${nearest.city}; path=/; max-age=31536000; samesite=lax`;
  router.push(
    `/search?${new URLSearchParams({ city: nearest.city, locality: nearest.slug, sort: "distance" })}`,
  );
  return null;
}
