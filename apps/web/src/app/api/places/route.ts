import { problemCode, searchPlaces } from "@nivasgo/api-client";
import { NextResponse, type NextRequest } from "next/server";
import { publicClient } from "@/lib/api";

/** Autocomplete proxy for the search box (keeps the API origin private; cached briefly). */
export async function GET(req: NextRequest) {
  const city = req.nextUrl.searchParams.get("city") ?? "";
  const q = (req.nextUrl.searchParams.get("q") ?? "").trim();
  if (!/^[a-z0-9-]{2,40}$/.test(city) || q.length < 2 || q.length > 80) {
    return NextResponse.json([], { status: 200 });
  }
  const { data, error } = await searchPlaces({ client: publicClient(300), query: { city, q } });
  if (!data) return NextResponse.json({ code: problemCode(error) }, { status: 502 });
  return NextResponse.json(data, { headers: { "Cache-Control": "public, max-age=60" } });
}
