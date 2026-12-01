import { listCities, listLocalities } from "@nivasgo/api-client";
import { NextResponse } from "next/server";
import { publicClient } from "@/lib/api";

/** Public locality centres of every active city, so "Near me" can be resolved in the browser. */
export async function GET() {
  const client = publicClient(3600);
  const { data: cities } = await listCities({ client });
  const lists = await Promise.all(
    (cities ?? []).map(async (c) => {
      const { data } = await listLocalities({ client, path: { city: c.slug } });
      return (data ?? []).map((l) => ({ city: c.slug, slug: l.slug, lat: l.lat, lng: l.lng }));
    }),
  );
  return NextResponse.json(lists.flat(), { headers: { "Cache-Control": "public, max-age=3600" } });
}
