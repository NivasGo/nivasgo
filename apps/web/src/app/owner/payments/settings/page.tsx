import { getPaymentSettings } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PaymentSettingsView } from "@/components/owner/upi/PaymentSettingsView";
import { Alert, PageHeader } from "@/components/owner/ui";
import { mobileLoginEnabled } from "@/lib/auth-options";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "uo.ps.title"), robots: { index: false, follow: false } };
}

/** Payment settings (design screens 6 and 7): UPI ID, how people can pay, bed hold time. Owners only. */
export default async function PaymentSettingsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/payments/settings");
  if (!ctx.isOwner) redirect("/owner/payments");
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const { data } = p
    ? await getPaymentSettings({ client, headers: { "x-operator-id": p.operator_id } })
    : { data: undefined };
  return (
    <OwnerShell ctx={ctx} locale={locale} active="paymentSettings">
      <PageHeader title={t(locale, "uo.ps.title")} />
      {!p || !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <PaymentSettingsView
          locale={locale}
          settings={data}
          properties={ctx.properties
            .filter((x) => x.operator_id === p.operator_id)
            .map((x) => ({ id: x.id, name: x.name }))}
          operatorId={p.operator_id}
          phone={ctx.user.phone}
          hasPassword={ctx.user.has_password}
          mobileLogin={await mobileLoginEnabled()}
        />
      )}
    </OwnerShell>
  );
}
