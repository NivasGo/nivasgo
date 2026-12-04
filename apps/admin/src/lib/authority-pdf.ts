import { ADMIN_SESSION, apiHeaders, apiUrl, currentUser } from "@nivasgo/web-session";
import { cookies } from "next/headers";
import { NextResponse } from "next/server";

/**
 * Streams a watermarked authority PDF from the API (docs/adr/0023). The API checks the role, TOTP, the
 * jurisdiction and the request window, records the export and audits it. Never cached; no referrer.
 */
export async function proxyAuthorityPdf(apiPath: string, filename: string): Promise<NextResponse> {
  const user = await currentUser(ADMIN_SESSION);
  if (!user?.mfa.satisfied) return new NextResponse(null, { status: 404 });
  const token = (await cookies()).get(ADMIN_SESSION.accessCookie)?.value;
  const r = await fetch(`${apiUrl()}${apiPath}`, {
    headers: apiHeaders({ Authorization: `Bearer ${token}` }),
    cache: "no-store",
  });
  if (!r.ok || !r.body) {
    return new NextResponse(null, { status: [403, 409].includes(r.status) ? r.status : 404 });
  }
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": `attachment; filename="${filename}"`,
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
      "X-Export-Id": r.headers.get("x-export-id") ?? "",
    },
  });
}

export const pdfLanguage = (v: string | null) => (v === "te" ? "te" : "en");
