import { getPaymentSettings } from "@nivasgo/api-client";
import { formatDayMonth, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { ConfirmChangeByEmail } from "@/components/owner/upi/ConfirmChangeByEmail";
import { Alert, Card, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "uo.ps.cc.title"), robots: { index: false, follow: false } };
}

/**
 * The page the emailed confirm link opens (payout account change, migration 086). The owner must be signed in as
 * the owner the link was sent to: the API needs both this session and the link's token.
 */
export default async function ConfirmChangePage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const locale = await getLocale();
  const token = (await searchParams).token ?? "";
  const ctx = await ownerContext(
    `/owner/payments/confirm-change?token=${encodeURIComponent(token)}`,
  );
  if (!ctx.isOwner) redirect("/owner/payments");
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const { data } = p
    ? await getPaymentSettings({ client, headers: { "x-operator-id": p.operator_id } })
    : { data: undefined };
  const change = data?.online_change ?? null;
  return (
    <OwnerShell ctx={ctx} locale={locale} active="paymentSettings">
      <PageHeader title={t(locale, "uo.ps.cc.title")} />
      {!p || !token ? (
        <Alert tone="error">{t(locale, "error.link_invalid")}</Alert>
      ) : (
        <Card title={t(locale, "uo.ps.change.title")} icon="card">
          {change && (
            <p>
              {t(locale, "uo.ps.cc.text", {
                bank: change.bank_last4 ? `•• ${change.bank_last4}` : "—",
                date: formatDayMonth(locale, change.requested_at.slice(0, 10)),
              })}
            </p>
          )}
          <p>{t(locale, "uo.ps.change.notYou")}</p>
          <ConfirmChangeByEmail locale={locale} token={token} operatorId={p.operator_id} />
        </Card>
      )}
    </OwnerShell>
  );
}
