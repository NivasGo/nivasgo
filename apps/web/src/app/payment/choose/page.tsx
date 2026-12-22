import { myBookings, payOptions } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { startBookingUpiAction } from "@/app/payment/upi-actions";
import { payBookingAction } from "@/app/payment/actions";
import { Icon } from "@/components/icons";
import { PayButton } from "@/components/PayButton";
import { PublicShell } from "@/components/PublicShell";
import { ChooseUpiButton, MethodLabel, methodCard } from "@/components/UpiPay";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";
import { reasonText } from "@/lib/upi";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "upay.choose"), robots: { index: false, follow: false } };
}

/** Screen 1: the booking amount of an accepted booking, by UPI or online (whichever the owner offers). */
export default async function ChoosePage({
  searchParams,
}: {
  searchParams: Promise<{ booking?: string }>;
}) {
  const { booking: ref } = await searchParams;
  if (!ref || !/^BK-[2-9A-HJ-NP-Z]{6}$/.test(ref)) notFound();
  if (!(await currentUser(WEB_SESSION)))
    redirect(`/login?next=${encodeURIComponent(`/payment/choose?booking=${ref}`)}`);
  const locale = await getLocale();
  const client = await sessionClient(WEB_SESSION);
  const list = await myBookings({ client, query: { limit: 50 } });
  const booking = list.data?.items.find((b) => b.ref === ref);
  if (!booking) notFound();
  const opts = await payOptions({
    client,
    query: { purpose: "booking_amount", booking_id: booking.id },
  });
  const amount = formatPaise(booking.booking_amount_paise);
  const upi = opts.data?.upi;
  const online = opts.data?.online;

  // Only Pay by UPI is offered: straight in (the same order every time it is opened).
  if (upi?.offered && !online?.offered) {
    const r = await startBookingUpiAction(ref);
    if (r.ok) redirect(`/payment/upi/${r.data.ref}`);
  }

  return (
    <PublicShell locale={locale} city={await getCity()} tab="bookings" muted>
      <div className="mx-auto flex max-w-[35rem] flex-col gap-4 px-4 py-6">
        <Link
          href={`/bookings?ref=${booking.ref}`}
          className="flex min-h-11 w-fit items-center gap-1 font-semibold no-underline"
        >
          <Icon name="chevron-left" size={20} />
          {t(locale, "bookingsAndVisits")}
        </Link>
        <h1 className="type-h1">{t(locale, "upay.title", { amount })}</h1>
        {!opts.data ? (
          <p role="alert" className="text-danger">
            {errorMessage(locale, "network_error")}
          </p>
        ) : (
          <>
            <section className="flex flex-col gap-1 rounded-card border border-line bg-surface p-5">
              <span className="text-ink-muted">{t(locale, "upay.for")}</span>
              <b>
                {t(locale, "upay.for.booking", { place: booking.listing.name, ref: booking.ref })}
              </b>
              <span className="text-ink-muted" data-testid="payee-paying">
                {t(locale, "payee.paying", {
                  payee: booking.listing.payee_name,
                  property: booking.listing.name,
                })}
              </span>
              <span className="text-ink-muted">{t(locale, "upay.amount")}</span>
              <b className="type-h1">{amount}</b>
              <span className="text-ink-muted">{t(locale, "upay.adjusted")}</span>
            </section>
            {!upi?.offered && !online?.offered ? (
              <section
                role="status"
                className="flex flex-col gap-2 rounded-card bg-warn-bg p-5 text-warn-text"
              >
                <b>{t(locale, "upay.neither.title")}</b>
                <span>{t(locale, "upay.neither.body")}</span>
                {[upi, online].map((o, i) => (
                  <span key={i} className="text-small">
                    {t(locale, "upay.notOffered", {
                      method: t(locale, i === 0 ? "upay.upi" : "upay.online"),
                      reason: reasonText(locale, o?.reason),
                    })}
                  </span>
                ))}
              </section>
            ) : (
              <>
                <h2 className="text-lead font-semibold">{t(locale, "upay.choose")}</h2>
                {upi?.offered && <ChooseUpiButton bookingRef={ref} locale={locale} />}
                {online?.offered && (
                  <PayButton
                    label={
                      <MethodLabel
                        icon="card"
                        title={t(locale, "upay.online")}
                        sub={t(locale, "upay.online.sub")}
                      />
                    }
                    start={payBookingAction.bind(null, booking.id)}
                    locale={locale}
                    className={methodCard}
                  />
                )}
                {!upi?.offered && (
                  <p className="text-small text-ink-muted" data-testid="upi-reason">
                    {t(locale, "upay.notOffered", {
                      method: t(locale, "upay.upi"),
                      reason: reasonText(locale, upi?.reason),
                    })}
                  </p>
                )}
                {!online?.offered && (
                  <p className="text-small text-ink-muted" data-testid="online-reason">
                    {t(locale, "upay.notOffered", {
                      method: t(locale, "upay.online"),
                      reason: reasonText(locale, online?.reason),
                    })}
                  </p>
                )}
                <span className="flex items-center gap-2 font-semibold text-available">
                  <Icon name="check" size={18} />
                  {t(locale, "upay.nofee")}
                </span>
              </>
            )}
          </>
        )}
      </div>
    </PublicShell>
  );
}
