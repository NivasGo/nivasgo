import {
  dashboard,
  listResidents,
  onlinePayments,
  pendingRent,
  propertyPayments,
  upiPaymentsToConfirm,
} from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { BillRunButton } from "@/components/owner/BillRunButton";
import { OpButton } from "@/components/owner/OpButton";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PaymentsBoard } from "@/components/owner/PaymentsBoard";
import { ToConfirmList } from "@/components/owner/upi/UpiLists";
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
  const { stay } = await searchParams;
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/payments");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const [residents, payments, online, dash, toConfirm, pendingParts] = p
    ? await Promise.all([
        listResidents({ client, path: { property_id: p.id }, query: { limit: 100 } }),
        propertyPayments({ client, path: { property_id: p.id }, query: { limit: 30 } }),
        onlinePayments({ client, path: { property_id: p.id } }),
        dashboard({ client, path: { property_id: p.id } }),
        upiPaymentsToConfirm({
          client,
          headers: { "x-operator-id": p.operator_id },
          query: { limit: 20 },
        }),
        pendingRent({ client, query: { property_id: p.id, limit: 100 } }),
      ])
    : [
        { data: undefined },
        { data: undefined },
        { data: undefined },
        { data: undefined },
        { data: undefined },
        { data: undefined },
      ];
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
        <>
          {/* Payments to confirm sit above Record rent: money that already reached the owner's UPI app. */}
          {p && toConfirm.data && toConfirm.data.items.length > 0 && (
            <ToConfirmList
              locale={locale}
              items={toConfirm.data.items}
              operatorId={p.operator_id}
            />
          )}
          <PaymentsBoard
            locale={locale}
            online={online.data}
            residents={residents.data.items}
            payments={payments.data.items}
            isOwner={ctx.isOwner}
            total={dash.data.pending_rent_paise}
            stay={stay}
            electricity={Object.fromEntries(
              (pendingParts.data?.items ?? [])
                .filter((x) => x.electricity_paise > 0)
                .map((x) => [x.stay_id, x.electricity_paise]),
            )}
          />
        </>
      )}
    </OwnerShell>
  );
}
