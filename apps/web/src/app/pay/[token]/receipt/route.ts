import { apiHeaders, apiUrl } from "@nivasgo/web-session";
import { NextResponse, type NextRequest } from "next/server";

/** The receipt PDF of a paid pay link (the token is the credential). Never cached. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) return new NextResponse(null, { status: 404 });
  const asked = req.nextUrl.searchParams.get("language");
  const language = asked === "te" || asked === "hi" ? asked : "en";
  const r = await fetch(`${apiUrl()}/v1/pay/${token}/receipt.pdf?language=${language}`, {
    headers: apiHeaders(),
    cache: "no-store",
  });
  if (!r.ok || !r.body) return new NextResponse(null, { status: 404 });
  return new NextResponse(r.body, {
    headers: {
      "Content-Type": "application/pdf",
      "Content-Disposition": r.headers.get("content-disposition") ?? "attachment",
      "Cache-Control": "no-store",
      "Referrer-Policy": "no-referrer",
    },
  });
}
