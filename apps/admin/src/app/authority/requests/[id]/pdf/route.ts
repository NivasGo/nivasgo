import { NextResponse, type NextRequest } from "next/server";
import { pdfLanguage, proxyAuthorityPdf } from "@/lib/authority-pdf";

/** The residents an open request covers, as a watermarked PDF. */
export async function GET(req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) return new NextResponse(null, { status: 404 });
  const language = pdfLanguage(req.nextUrl.searchParams.get("language"));
  return proxyAuthorityPdf(
    `/v1/authority/requests/${id}/residents.pdf?language=${language}`,
    "nivasgo-residents.pdf",
  );
}
