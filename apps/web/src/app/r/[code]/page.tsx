import { resolveRequestLink } from "@nivasgo/api-client";
import { errorMessage, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PageHeader, btn } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export const metadata: Metadata = { robots: { index: false, follow: false } };

// The short link in an owner's SMS or push (apps/api resolve_request_link): owner or warden login first (back here
// after), then the request it was made for, in the console. Resolving only reads; nothing is accepted or declined.
// An old link (7 days) says so, in plain words, with the way to Requests.
export default async function RequestLinkPage({ params }: { params: Promise<{ code: string }> }) {
  const locale = await getLocale();
  const { code } = await params;
  const ctx = await ownerContext(`/r/${encodeURIComponent(code)}`);
  const client = ctx.canManage ? await sessionClient(WEB_SESSION) : undefined;
  const { data, error, response } = client
    ? await resolveRequestLink({ client, path: { code } })
    : { data: undefined, error: { code: "forbidden" }, response: undefined };
  if (data) {
    // The SMS / push says "Accept or decline": open the Accept sheet (Cancel closes it; Decline is on the card).
    const reply = `&reply=${data.reply ?? "accept"}`;
    redirect(
      data.kind === "booking"
        ? `/owner/requests?booking=${data.request_id}${reply}`
        : "/owner/requests",
    );
  }
  const expired = response?.status === 410;
  return (
    <OwnerShell ctx={ctx} locale={locale} active="requests">
      <PageHeader title={t(locale, expired ? "owner.linkExpiredTitle" : "owner.requestsTitle")} />
      <p role={expired ? "status" : "alert"} className={expired ? "text-ink-muted" : "text-danger"}>
        {expired
          ? t(locale, "owner.linkExpiredBody")
          : errorMessage(locale, (error as { code?: string } | undefined)?.code ?? "generic")}
      </p>
      <Link href="/owner/requests" className={`${btn.secondary} self-start`}>
        {t(locale, "owner.requestsTitle")}
      </Link>
    </OwnerShell>
  );
}
