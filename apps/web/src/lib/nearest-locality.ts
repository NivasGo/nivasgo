/**
 * "Near me" and "Use my location" without sending the device's position anywhere (CLAUDE.md privacy rules):
 * the browser fetches the public locality centres (/api/localities) and picks the nearest one itself; only that
 * locality's slug goes into the search URL.
 */
export type NearbyLocality = { city: string; slug: string; lat: number; lng: number };

/** Nearest locality centre within 25 km (haversine), else null. */
export function nearestLocality(
  all: NearbyLocality[],
  lat: number,
  lng: number,
): NearbyLocality | null {
  const rad = (d: number) => (d * Math.PI) / 180;
  let best: NearbyLocality | null = null;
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

/**
 * Ask for the device's position (the browser's permission prompt appears now, never on page load), then return
 * the nearest public locality, optionally only in one city. Resolves null when permission is refused, the
 * position is unavailable, or nothing is within 25 km.
 */
export function locateNearestLocality(city?: string): Promise<NearbyLocality | null> {
  return new Promise((resolve) => {
    if (typeof navigator === "undefined" || !navigator.geolocation) return resolve(null);
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        const r = await fetch("/api/localities").catch(() => null);
        const all = r?.ok ? ((await r.json()) as NearbyLocality[]) : [];
        const pool = city ? all.filter((l) => l.city === city) : all;
        resolve(nearestLocality(pool, pos.coords.latitude, pos.coords.longitude));
      },
      () => resolve(null),
      { timeout: 8000, maximumAge: 300_000 },
    );
  });
}
