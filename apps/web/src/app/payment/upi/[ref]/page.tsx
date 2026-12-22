import { myDisputes, myUpiPayments } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import QRCode from "qrcode";
import { PublicShell } from "@/components/PublicShell";
import { PollRefresh, ReportUpiProblem, UpiPayPanel } from "@/components/UpiPay";
import { Reports, UpiStateCard, upiStateOf } from "@/components/UpiState";
import { mobileLoginEnabled } from "@/lib/auth-options";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";
import { whenText } from "@/lib/upi";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "upay.upi"), robots: { index: false, follow: false } };
}

/** A payment by UPI by its PY- reference: pay it, then wait for the owner, then see how it ended. */
export default async function UpiPaymentPage({ params }: { params: Promise<{ ref: string }> }) {
  const { ref } = await params;
  if (!/^PY-[2-9A-HJ-NP-Z]{6}$/.test(ref)) notFound();
  if (!(await currentUser(WEB_SESSION)))
    redirect(`/login?next=${encodeURIComponent(`/payment/upi/${ref}`)}`);
  const locale = await getLocale();
  const client = await sessionClient(WEB_SESSION);
  const [orders, disputes] = await Promise.all([myUpiPayments({ client }), myDisputes({ client })]);
  const failed = !orders.data;
  const order = orders.data?.items.find((o) => o.ref === ref);
  if (!failed && !order) notFound();
  const state = order ? upiStateOf(order) : "pay";
  const qr =
    order && state === "pay"
      ? await QRCode.toDataURL(order.upi_link, { margin: 1, width: 440 })
      : "";
  const amount = order ? formatPaise(order.amount_paise) : "";

  return (
    <PublicShell locale={locale} city={await getCity()} tab="bookings" muted>
      <div className="mx-auto flex max-w-[75rem] flex-col gap-4 px-4 py-6 sm:px-6">
        {failed || !order ? (
          <p role="alert" className="text-danger">
            {errorMessage(locale, "network_error")}
          </p>
        ) : (
          <>
            <h1 className="type-h1">{t(locale, "upay.titleUpi", { amount })}</h1>
            <p className="text-ink-muted" data-testid="payee-paying">
              {t(locale, "payee.paying", { payee: order.payee_name, property: order.property })}
            </p>
            {(state === "waiting" || state === "pay") && <PollRefresh />}
            {state === "pay" ? (
              <>
                <p className="text-small text-ink-muted">
                  {t(locale, "upay.validTill", {
                    when: whenText(locale, order.expires_at),
                  })}
                </p>
                <UpiPayPanel order={order} locale={locale} qr={qr} />
                <div className="flex max-w-[35rem] flex-col gap-2">
                  {!(disputes.data ?? []).some(
                    (d) =>
                      d.kind === "upi_payment" &&
                      d.payment_ref === order.ref &&
                      d.status === "open",
                  ) && <ReportUpiProblem paymentId={order.id} locale={locale} />}
                  <Reports locale={locale} order={order} disputes={disputes.data ?? []} />
                </div>
              </>
            ) : (
              <div className="max-w-[35rem]">
                <UpiStateCard
                  order={order}
                  disputes={disputes.data ?? []}
                  locale={locale}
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
