import { problemCode, readFile } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { ADMIN_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { NextResponse, type NextRequest } from "next/server";
import { getLocale } from "@/lib/locale";

// Why a file cannot be opened yet (or ever), with the HTTP status the page answers.
const SCAN_STATUS: Record<string, number> = {
  file_scan_pending: 409,
  file_quarantined: 410,
  file_scan_failed: 422,
};

/** Opens a private file: the API checks the role, writes the audit row and returns a ≤ 5-minute link. */
export async function GET(_req: NextRequest, { params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  const user = await currentUser(ADMIN_SESSION);
  if (!/^[0-9a-f-]{36}$/i.test(id) || !user?.mfa.satisfied) {
    return new NextResponse(null, { status: 404 });
  }
  const { data, error } = await readFile({
    client: await sessionClient(ADMIN_SESSION),
    path: { upload_id: id },
  });
  if (!data) {
    // Still being scanned for viruses, quarantined, or no verdict possible: say so instead of a blank page.
    const code = problemCode(error);
    const status = SCAN_STATUS[code];
    if (status) {
      return new NextResponse(errorMessage(await getLocale(), code), {
        status,
        headers: { "Content-Type": "text/plain; charset=utf-8", "Cache-Control": "no-store" },
      });
    }
    return new NextResponse(null, { status: 404 });
  }
  return NextResponse.redirect(data.url, {
    headers: { "Cache-Control": "no-store", "Referrer-Policy": "no-referrer" },
  });
}
