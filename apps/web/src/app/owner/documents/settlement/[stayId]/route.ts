import { WEB_SESSION, apiHeaders, apiUrl, currentUser } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

/** Move-out settlement statement PDF, with the owner's session (the API checks scope and audits). */
export async function GET(req: NextRequest, { params }: { params: Promise<{ stayId: string }> }) {
  const { stayId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(stayId) || !(await currentUser(WEB_SESSION))) {
    return new NextResponse(null, { status: 404 });
  }
  const language = req.nextUrl.searchParams.get("language") === "te" ? "te" : "en";
  const token = (await cookies()).get(WEB_SESSION.accessCookie)?.value;
  const r = await fetch(`${apiUrl()}/v1/stays/${stayId}/settlement.pdf?language=${language}`, {
    headers: apiHeaders({ Authorization: `Bearer ${token}` }),
    cache: "no-store",
  });
  if (!r.ok || !r.body) return new NextResponse(null, { status: r.status === 403 ? 403 : 404 });
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": r.headers.get("content-disposition") ?? "attachment",
      "Cache-Control": "no-store",
    },
  });
}
