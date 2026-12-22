import { paymentStatus } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { PaymentWatcher } from "@/components/PaymentWatcher";
import { PublicShell } from "@/components/PublicShell";
import { liveClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "payment.title"), robots: { index: false, follow: false } };
}

/** Where the gateway returns the payer. The outcome comes from the gateway's webhook, not the URL. */
export default async function PaymentReturnPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  if (!/^ng_[0-9a-f]{24}$/.test(reference)) notFound();
  const { data } = await paymentStatus({ client: await liveClient(), path: { reference } });
  if (!data) notFound();
  const locale = await getLocale();
  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[35rem] flex-col gap-4 px-4 py-10">
        <h1 className="type-h1">{t(locale, "payment.title")}</h1>
        <p className="text-ink-muted" data-testid="payee-paying">
          {t(locale, data.status === "paid" ? "payee.paidTo" : "payee.paying", {
            payee: data.payee_name,
            property: data.property,
          })}
        </p>
        <PaymentWatcher locale={locale} initial={data} />
      </div>
    </PublicShell>
  );
}
