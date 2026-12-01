import { problemCode, resolvePlace } from "@nivasgo/api-client";
import { NextResponse, type NextRequest } from "next/server";
import { publicClient } from "@/lib/api";

/** Coordinates for a provider suggestion, used for one search and never stored. */
export async function GET(req: NextRequest) {
  const ref = req.nextUrl.searchParams.get("ref") ?? "";
  if (!/^[a-z]+:[A-Za-z0-9_\-:.]{1,290}$/.test(ref)) {
    return NextResponse.json({ code: "validation_failed" }, { status: 422 });
  }
  const { data, error } = await resolvePlace({ client: publicClient(0), query: { ref } });
  if (!data) return NextResponse.json({ code: problemCode(error) }, { status: 404 });
  return NextResponse.json(data);
}
