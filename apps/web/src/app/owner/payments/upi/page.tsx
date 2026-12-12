import { lateUpiPayments, receivedUpiPayments, upiPaymentsToConfirm } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { LateList, ReceivedList, ToConfirmList } from "@/components/owner/upi/UpiLists";
import { Alert, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "uo.title"), robots: { index: false, follow: false } };
}

/**
 * Payments to confirm (Srini, PR 192, design screens 4 and 5): Pay by UPI payments waiting for Received / Not
 * received, bookings paid after the hold ended, and what was received in the last 90 days (Record a refund, owners
 * only). Owners and wardens; operator-wide. The UPI ID is never shown here.
 */
export default async function UpiPaymentsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/payments/upi");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const headers = p ? { "x-operator-id": p.operator_id } : undefined;
  const [confirm, late, received] = p
    ? await Promise.all([
        upiPaymentsToConfirm({ client, headers, query: { limit: 50 } }),
        lateUpiPayments({ client, headers, query: { limit: 50 } }),
        receivedUpiPayments({ client, headers, query: { limit: 50 } }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }];
  return (
    <OwnerShell ctx={ctx} locale={locale} active="upiConfirm">
      <PageHeader title={t(locale, "uo.title")} sub={p?.name} />
      {!p || !confirm.data || !late.data || !received.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <ToConfirmList locale={locale} items={confirm.data.items} operatorId={p.operator_id} />
          <LateList
            locale={locale}
            items={late.data.items}
            operatorId={p.operator_id}
            canRefund={ctx.isOwner}
          />
          <ReceivedList
            locale={locale}
            items={received.data.items}
            operatorId={p.operator_id}
            canRefund={ctx.isOwner}
          />
        </>
      )}
    </OwnerShell>
  );
}
