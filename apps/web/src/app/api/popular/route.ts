import { listLocalities, listShortcuts, type Place } from "@nivasgo/api-client";
import { NextResponse, type NextRequest } from "next/server";
import { publicClient } from "@/lib/api";

/**
 * "Popular in <city>" for the Where picker: the busiest areas (each with its count of places) and the first
 * colleges or offices people search by. Public data only (the same lists as the home page); cached briefly.
 */
export async function GET(req: NextRequest) {
  const city = req.nextUrl.searchParams.get("city") ?? "";
  if (!/^[a-z0-9-]{2,40}$/.test(city)) return NextResponse.json([], { status: 200 });
  const client = publicClient(300);
  const [{ data: localities }, { data: shortcuts }] = await Promise.all([
    listLocalities({ client, path: { city } }),
    listShortcuts({ client, path: { city } }),
  ]);
  const areas: Place[] = [...(localities ?? [])]
    .filter((l) => l.listings > 0)
    .sort((a, b) => b.listings - a.listings || b.available_beds - a.available_beds)
    .slice(0, 3)
    .map((l) => ({
      kind: "locality",
      slug: l.slug,
      name: l.name,
      name_te: l.name_te,
      secondary: null,
      ref: null,
      lat: null,
      lng: null,
      places: l.listings,
    }));
  const spots: Place[] = (shortcuts ?? [])
    .filter((s) => s.nearby.length > 0 && (s.landmark_slug || s.locality_slug))
    .slice(0, 2)
    .map((s) => ({
      kind: s.landmark_slug ? "landmark" : "locality",
      landmark_kind: s.icon,
      slug: s.landmark_slug ?? s.locality_slug,
      name: s.name,
      name_te: s.name_te,
      secondary: null,
      ref: null,
      lat: null,
      lng: null,
    }));
  return NextResponse.json([...areas, ...spots], {
    headers: { "Cache-Control": "public, max-age=300" },
  });
}
