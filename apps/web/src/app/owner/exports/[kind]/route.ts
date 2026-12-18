import { WEB_SESSION, apiHeaders, apiUrl, currentUser } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { NextResponse, type NextRequest } from "next/server";

const KINDS: Record<string, string> = {
  "resident-register.pdf": "resident-register.pdf",
  "resident-register.csv": "resident-register.csv",
  "rent-roll.pdf": "rent-roll.pdf",
  "rent-roll.csv": "rent-roll.csv",
};

/**
 * Downloads an export for the current PG with the owner's session (the API checks the role and
 * writes the audit row). Files are streamed, never cached.
 */
export async function GET(req: NextRequest, { params }: { params: Promise<{ kind: string }> }) {
  const { kind } = await params;
  const property = req.nextUrl.searchParams.get("property") ?? "";
  const asked = req.nextUrl.searchParams.get("language");
  const language = asked === "te" || asked === "hi" ? asked : "en";
  if (!KINDS[kind] || !/^[0-9a-f-]{36}$/i.test(property) || !(await currentUser(WEB_SESSION))) {
    return new NextResponse(null, { status: 404 });
  }
  const token = (await cookies()).get(WEB_SESSION.accessCookie)?.value;
  const url = `${apiUrl()}/v1/properties/${property}/exports/${KINDS[kind]}${kind.endsWith(".pdf") ? `?language=${language}` : ""}`;
  const r = await fetch(url, {
    headers: apiHeaders({ Authorization: `Bearer ${token}` }),
    cache: "no-store",
  });
  if (!r.ok || !r.body) return new NextResponse(null, { status: r.status === 403 ? 403 : 404 });
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": r.headers.get("content-type") ?? "application/octet-stream",
      "Content-Disposition": r.headers.get("content-disposition") ?? "attachment",
      "Cache-Control": "no-store",
    },
  });
}
