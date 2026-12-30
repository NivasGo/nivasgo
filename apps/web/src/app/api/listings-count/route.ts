import { searchListings } from "@nivasgo/api-client";
import { NextResponse, type NextRequest } from "next/server";
import { publicClient } from "@/lib/api";
import { apiQuery, toApiQuery } from "@/lib/search";

/** How many places match the filters (the phone filter sheet's "Show N places"). Counts only. */
export async function GET(req: NextRequest) {
  const params: Record<string, string | string[]> = {};
  for (const key of new Set(req.nextUrl.searchParams.keys())) {
    const all = req.nextUrl.searchParams.getAll(key);
    params[key] = all.length > 1 ? all : (all[0] ?? "");
  }
  const query = { ...toApiQuery(params), limit: 1, cursor: undefined };
  const { data } = await searchListings({ client: publicClient(30), query: apiQuery(query) });
  if (!data) return NextResponse.json({ count: null }, { status: 200 });
  return NextResponse.json(
    { count: data.total_listings },
    { headers: { "Cache-Control": "public, max-age=30" } },
  );
}
