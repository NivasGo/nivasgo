import type { NextRequest } from "next/server";
import { pdfLanguage, proxyAuthorityPdf } from "@/lib/authority-pdf";

/** The compliance list as a watermarked PDF (no resident information). */
export async function GET(req: NextRequest) {
  const q = req.nextUrl.searchParams;
  const params = new URLSearchParams({ language: pdfLanguage(q.get("language")) });
  const gender = q.get("gender");
  if (gender === "girls" || gender === "boys" || gender === "coed")
    params.set("gender_policy", gender);
  return proxyAuthorityPdf(
    `/v1/authority/properties/export.pdf?${params}`,
    "nivasgo-hostel-compliance.pdf",
  );
}
