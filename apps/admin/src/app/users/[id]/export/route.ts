import { ADMIN_SESSION, apiHeaders, apiUrl, currentUser } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

/** Downloads a person's data against their open data request. The API checks the role (platform
 * admin only) and the request, and logs the export with the request id. Never cached. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const request = req.nextUrl.searchParams.get("request") ?? "";
  const user = await currentUser(ADMIN_SESSION);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !/^[0-9a-f-]{36}$/i.test(request) || !user?.mfa.satisfied) {
    return new NextResponse(null, { status: 404 });
  }
  const token = (await cookies()).get(ADMIN_SESSION.accessCookie)?.value;
  const r = await fetch(`${apiUrl()}/v1/admin/users/${id}/export?request_id=${request}`, {
    headers: apiHeaders({ Authorization: `Bearer ${token}` }),
    cache: "no-store",
  });
  if (!r.ok || !r.body) {
    return new NextResponse(null, { status: [403, 409].includes(r.status) ? r.status : 404 });
  }
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": 'attachment; filename="nivasgo-data.json"',
      "Cache-Control": "no-store",
    },
  });
}
