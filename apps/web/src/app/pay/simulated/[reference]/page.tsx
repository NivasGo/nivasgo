import { simulatedOrder } from "@nivasgo/api-client";
import { formatPaise, t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { SimulatedPay } from "@/components/SimulatedPay";
import { liveClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";

export const metadata: Metadata = { robots: { index: false, follow: false } };

/**
 * The simulated gateway's payment page (development and tests). The API answers 404 in production,
 * so this page cannot exist there.
 */
export default async function SimulatedPaymentPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  if (!/^ng_[0-9a-f]{24}$/.test(reference)) notFound();
  const { data } = await simulatedOrder({ client: await liveClient(), path: { reference } });
  if (!data) notFound();
  const locale = await getLocale();
  return (
    <main id="main" className="mx-auto flex min-h-dvh max-w-[26.25rem] flex-col gap-4 px-4 py-10">
      <p className="rounded-card bg-warn-bg p-3 text-small text-warn-text">
        {t(locale, "sim.note")}
      </p>
      <h1 className="type-h1">{t(locale, "sim.title")}</h1>
      <div className="flex flex-col gap-1 rounded-card border border-line bg-surface p-5">
        <span className="text-ink-muted">{data.property}</span>
        <b className="type-h1">{formatPaise(data.amount_paise)}</b>
      </div>
      <SimulatedPay
        locale={locale}
        reference={reference}
        open={["created", "pending"].includes(data.status)}
      />
    </main>
  );
}
