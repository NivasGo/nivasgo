import { WEB_SESSION, apiHeaders, apiUrl, currentUser } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

/**
 * The Income & expenses download (CSV or PDF, docs/adr/0032), fetched with the owner's session: the API checks
 * reports.read and the operator, and writes the audit row. Streamed, never cached.
 */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const kind = q.get("kind") === "pdf" ? "pdf" : "csv";
  const uuid = /^[0-9a-f-]{36}$/i;
  const day = /^\d{4}-\d{2}-\d{2}$/;
  const property = q.get("property") ?? "";
  const operator = q.get("operator") ?? "";
  const start = q.get("start") ?? "";
  const end = q.get("end") ?? "";
  if (
    (property && !uuid.test(property)) ||
    (operator && !uuid.test(operator)) ||
    !day.test(start) ||
    !day.test(end) ||
    !(await currentUser(WEB_SESSION))
  ) {
    return new NextResponse(null, { status: 404 });
  }
  const params = new URLSearchParams({
    start,
    end,
    language: q.get("language") === "te" ? "te" : "en",
    ...(property ? { property_id: property } : {}),
  });
  const token = (await cookies()).get(WEB_SESSION.accessCookie)?.value;
  const r = await fetch(`${apiUrl()}/v1/book/export.${kind}?${params.toString()}`, {
    headers: apiHeaders({
      Authorization: `Bearer ${token}`,
      ...(operator ? { "X-Operator-Id": operator } : {}),
    }),
    cache: "no-store",
  });
  if (!r.ok || !r.body) return new NextResponse(null, { status: r.status === 403 ? 403 : 404 });
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": kind === "pdf" ? "application/pdf" : "text/csv; charset=utf-8",
      "Content-Disposition": r.headers.get("content-disposition") ?? "attachment",
      "Cache-Control": "no-store",
    },
  });
}
