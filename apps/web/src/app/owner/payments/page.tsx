import { dashboard, listResidents, onlinePayments, propertyPayments } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BillRunButton } from "@/components/owner/BillRunButton";
import { OpButton } from "@/components/owner/OpButton";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PaymentsBoard } from "@/components/owner/PaymentsBoard";
import { Alert, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "payments"), robots: { index: false, follow: false } };
}

/** Pending rent, pay links, payments received (by hand and online), receipts and reversals. */
export default async function PaymentsPage({
  searchParams,
}: {
  searchParams: Promise<{ stay?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/payments");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  // Residents' "Record rent" opens the form with that resident chosen (a stay id, never personal data).
  const { stay } = await searchParams;
  const preselect = stay && /^[0-9a-f-]{36}$/i.test(stay) ? stay : undefined;
  const client = await sessionClient(WEB_SESSION);
  const [residents, payments, online, dash] = p
    ? await Promise.all([
        listResidents({ client, path: { property_id: p.id }, query: { limit: 100 } }),
        propertyPayments({ client, path: { property_id: p.id }, query: { limit: 30 } }),
        onlinePayments({ client, path: { property_id: p.id } }),
        dashboard({ client, path: { property_id: p.id } }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }, { data: undefined }];
  const period = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .slice(0, 7);
  const owing = (residents.data?.items ?? []).filter((r) => r.pending_rent_paise > 0).length;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="payments">
      <PageHeader
        title={t(locale, "payments")}
        sub={p?.name}
        actions={
          p ? (
            <span className="flex flex-wrap gap-2">
              {ctx.isOwner && (
                <BillRunButton period={period} operatorId={p.operator_id} locale={locale} />
              )}
              {owing > 0 && (
                <OpButton
                  op={{ op: "remind", propertyId: p.id }}
                  label={t(locale, "oc.remindAll")}
                  done={t(locale, "oc.reminded", { count: owing })}
                  locale={locale}
                />
              )}
            </span>
          ) : undefined
        }
      />
      {!residents.data || !payments.data || !online.data || !dash.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <PaymentsBoard
          locale={locale}
          online={online.data}
          residents={residents.data.items}
          payments={payments.data.items}
          isOwner={ctx.isOwner}
          total={dash.data.pending_rent_paise}
          preselect={preselect}
        />
      )}
    </OwnerShell>
  );
}
