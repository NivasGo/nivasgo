import { WEB_SESSION, apiHeaders, apiUrl, currentUser } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

/** Downloads a copy of my data (DPDP Act). The API records the export; the file is never cached. */
export async function GET() {
  if (!(await currentUser(WEB_SESSION))) return new NextResponse(null, { status: 404 });
  const token = (await cookies()).get(WEB_SESSION.accessCookie)?.value;
  const r = await fetch(`${apiUrl()}/v1/me/data-export`, {
    headers: apiHeaders({ Authorization: `Bearer ${token}` }),
    cache: "no-store",
  });
  if (!r.ok || !r.body) return new NextResponse(null, { status: r.status === 403 ? 403 : 404 });
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Content-Disposition": 'attachment; filename="nivasgo-my-data.json"',
      "Cache-Control": "no-store",
    },
  });
}
