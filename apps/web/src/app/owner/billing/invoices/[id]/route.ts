import { WEB_SESSION, apiHeaders, apiUrl, currentUser } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

/**
 * A GST invoice PDF for the owner's plan (docs/adr/0031), fetched with the owner's session (the API checks
 * plan.read and that the invoice is this operator's). Streamed, never cached.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const operator = req.nextUrl.searchParams.get("operator") ?? "";
  const language = req.nextUrl.searchParams.get("language") === "te" ? "te" : "en";
  const uuid = /^[0-9a-f-]{36}$/i;
  if (!uuid.test(id) || (operator && !uuid.test(operator)) || !(await currentUser(WEB_SESSION))) {
    return new NextResponse(null, { status: 404 });
  }
  const token = (await cookies()).get(WEB_SESSION.accessCookie)?.value;
  const r = await fetch(
    `${apiUrl()}/v1/owner/plan/invoices/${id}/invoice.pdf?language=${language}`,
    {
      headers: apiHeaders({
        Authorization: `Bearer ${token}`,
        ...(operator ? { "X-Operator-Id": operator } : {}),
      }),
      cache: "no-store",
    },
  );
  if (!r.ok || !r.body) return new NextResponse(null, { status: r.status === 403 ? 403 : 404 });
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": r.headers.get("content-disposition") ?? "attachment",
      "Cache-Control": "no-store",
    },
  });
}
