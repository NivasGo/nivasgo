import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { AppCheckout } from "@/components/AppCheckout";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "payment.title"), robots: { index: false, follow: false } };
}

/**
 * Opened by the NivasGo app in an in-app browser (docs/adr/0024): the app started the payment with the API
 * and passes the gateway values in the URL fragment (#p=…), which is never sent to a server. This page
 * only opens the gateway; the outcome comes from the gateway's webhook, as on the web.
 */
export default async function AppCheckoutPage({
  params,
}: {
  params: Promise<{ reference: string }>;
}) {
  const { reference } = await params;
  if (!/^ng_[0-9a-f]{24}$/.test(reference)) notFound();
  const locale = await getLocale();
  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[560px] flex-col gap-4 px-4 py-10">
        <h1 className="text-title font-bold">{t(locale, "payment.title")}</h1>
        <AppCheckout locale={locale} reference={reference} />
      </div>
    </PublicShell>
  );
}
