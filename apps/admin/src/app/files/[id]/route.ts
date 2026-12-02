import { readFile } from "@nivasgo/api-client";
import { ADMIN_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { NextResponse, type NextRequest } from "next/server";

/** Opens a private file: the API checks the role, writes the audit row and returns a ≤ 5-minute link. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser(ADMIN_SESSION);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !user?.mfa.satisfied) {
    return new NextResponse(null, { status: 404 });
  }
  const { data } = await readFile({
    client: await sessionClient(ADMIN_SESSION),
    path: { upload_id: id },
  });
  if (!data) return new NextResponse(null, { status: 404 });
  return NextResponse.redirect(data.url, {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
