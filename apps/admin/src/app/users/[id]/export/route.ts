import { ADMIN_SESSION, apiUrl, currentUser } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

/** Downloads a person's data for a request made outside the app. The API checks the role and logs
 * the export with the reason. Never cached. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const reason = (req.nextUrl.searchParams.get("reason") ?? "").trim().slice(0, 200);
  const user = await currentUser(ADMIN_SESSION);
  if (!/^[0-9a-f-]{36}$/i.test(id) || reason.length < 5 || !user?.mfa.satisfied) {
    return new NextResponse(null, { status: 404 });
  }
  const token = (await cookies()).get(ADMIN_SESSION.accessCookie)?.value;
  const r = await fetch(
    `${apiUrl()}/v1/admin/users/${id}/export?reason=${encodeURIComponent(reason)}`,
    { headers: { Authorization: `Bearer ${token}` }, cache: "no-store" },
  );
  if (!r.ok || !r.body) return new NextResponse(null, { status: r.status === 403 ? 403 : 404 });
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": "application/json",
      "Content-Disposition": 'attachment; filename="nivasgo-data.json"',
      "Cache-Control": "no-store",
    },
  });
}
