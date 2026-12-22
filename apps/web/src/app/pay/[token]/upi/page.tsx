import { getLinkUpiPayment, getPayLink, payLinkByUpi, problemCode } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { PublicShell } from "@/components/PublicShell";
import { PollRefresh, UpiPayPanel } from "@/components/UpiPay";
import { UpiStateCard, upiStateOf } from "@/components/UpiState";
import { mobileLoginEnabled } from "@/lib/auth-options";
import { liveClient } from "@/lib/api";
import { getLocale, getLocaleFor } from "@/lib/locale";
import { getCity } from "@/lib/site";
import { whenText } from "@/lib/upi";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  // The token is a credential: never indexed, never sent on as a referrer.
  return {
    title: t(locale, "upay.upi"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/**
 * "Pay by UPI" from a pay link, with no login: the link's secret token (sent only to the resident's mobile) is the
 * proof, for this one payment (its amount, its stay). Shows the owner's UPI ID, then "I've paid", then the
 * owner's answer. The app opens the same link itself when installed (App Links).
 */
export default async function PayLinkUpiPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string | string[]; start?: string }>;
}) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) notFound();
  const { lang, start } = await searchParams;
  const locale = await getLocaleFor(lang);
  const client = await liveClient();
  const link = (await getPayLink({ client, path: { token } })).data;
  if (!link) notFound();
  // Pay by UPI / Pay again (?start=1) opens the payment once, then lands on the plain address, so the page's
  // re-reads while the owner answers only read.
  if (start === "1") {
    await payLinkByUpi({ client, path: { token } });
    redirect(`/pay/${token}/upi?lang=${locale}`);
  }
  const seen = await getLinkUpiPayment({ client, path: { token } });
  const opened =
    !seen.data && problemCode(seen.error) === "payment_not_found"
      ? await payLinkByUpi({ client, path: { token } })
      : seen;
  const { data: order, error } = opened;
  const state = order ? upiStateOf(order) : null;
  const qr =
    order && state === "pay"
      ? await QRCode.toDataURL(order.upi_link, { margin: 1, width: 440 })
      : "";
  const back = (
    <Link href={`/pay/${token}?lang=${locale}`} className="flex min-h-11 items-center">
      {t(locale, link.purpose === "deposit" ? "pay.titleDeposit" : "pay.title")}
    </Link>
  );
  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[75rem] flex-col gap-4 px-4 py-6 sm:px-6">
        {!order ? (
          <div className="flex max-w-[30rem] flex-col gap-4">
            <h1 className="type-h1">{t(locale, "upay.upi")}</h1>
            <p role="alert" className="rounded-card bg-warn-bg p-5 text-warn-text">
              {errorMessage(locale, problemCode(error))}
            </p>
            {back}
          </div>
        ) : (
          <>
            <h1 className="type-h1">
              {t(locale, "upay.titleUpi", { amount: formatPaise(order.amount_paise) })}
            </h1>
            <p className="text-ink-muted" data-testid="payee-paying">
              {t(locale, "payee.paying", { payee: order.payee_name, property: order.property })}
            </p>
            {(state === "waiting" || state === "pay") && <PollRefresh />}
            {state === "pay" ? (
              <>
                <p className="text-small text-ink-muted">
                  {t(locale, "upay.validTill", { when: whenText(locale, order.expires_at) })}
                </p>
                <UpiPayPanel order={order} locale={locale} qr={qr} linkToken={token} />
              </>
            ) : (
              <div className="max-w-[35rem]">
                <UpiStateCard
                  order={order}
                  disputes={[]}
                  locale={locale}
                  payLinkToken={token}
                  mobileLogin={await mobileLoginEnabled()}
                />
              </div>
            )}
          </>
        )}
      </div>
    </PublicShell>
  );
}
