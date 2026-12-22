import { getPayLink } from "@nivasgo/api-client";
import {
  formatDayMonth,
  formatMonthName,
  formatPaise,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { startLinkAction } from "@/app/payment/actions";
import { PayButton } from "@/components/PayButton";
import { MethodLabel, methodCard } from "@/components/UpiPay";
import { PublicShell } from "@/components/PublicShell";
import { liveClient } from "@/lib/api";
import { getLocale, getLocaleFor } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  // The token is a credential: never indexed, never sent on as a referrer.
  return {
    title: t(locale, "pay.title"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

const primary =
  "flex h-12 w-full items-center justify-center rounded-chip bg-ink px-5 text-body font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover";

/**
 * A link that can't be used any more says why and what to do, in plain words (Srini, 2026-12-08): replaced by a
 * newer link (the owner pressed Remind or sent a new one), expired, or not a link we know. Never an error page.
 */
function LinkGone({
  locale,
  kind,
  property,
}: {
  locale: Locale;
  kind: "replaced" | "expired" | "invalid";
  property?: string;
}) {
  return (
    <section
      role="status"
      aria-labelledby="pay-gone"
      data-testid={`pay-${kind}`}
      className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5"
    >
      <h2 id="pay-gone" className="type-h3">
        {t(locale, `pay.${kind}Title` as MessageKey)}
      </h2>
      <p className="text-ink-muted">
        {t(locale, `pay.${kind}Body` as MessageKey, { property: property ?? "" })}
      </p>
    </section>
  );
}

/** A resident's pay link from SMS/WhatsApp. No login; shows the PG and the amount, nothing personal. */
export default async function PayLinkPage({
  params,
  searchParams,
}: {
  params: Promise<{ token: string }>;
  searchParams: Promise<{ lang?: string | string[] }>;
}) {
  const { token } = await params;
  const lang = (await searchParams).lang;
  const locale = await getLocaleFor(lang);
  const link = /^[A-Za-z0-9_-]{16,64}$/.test(token)
    ? (await getPayLink({ client: await liveClient(), path: { token } })).data
    : undefined;
  if (!link || link.status === "cancelled") {
    // A replaced link shows the property (whose message to look for), not the old amount.
    return (
      <PublicShell locale={locale} city={await getCity()}>
        <div className="mx-auto flex max-w-[30rem] flex-col gap-4 px-4 py-10">
          <h1 className="type-h1">
            {t(locale, link?.purpose === "deposit" ? "pay.titleDeposit" : "pay.title")}
          </h1>
          {link && <span className="text-ink-muted">{link.property}</span>}
          <LinkGone
            locale={locale}
            kind={link ? "replaced" : "invalid"}
            property={link?.property}
          />
        </div>
      </PublicShell>
    );
  }
  const amount = formatPaise(link.amount_paise);
  const start = async () => {
    "use server";
    return startLinkAction(token);
  };

  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[30rem] flex-col gap-4 px-4 py-10">
        <h1 className="type-h1">
          {t(locale, link.purpose === "rent" ? "pay.title" : "pay.titleDeposit")}
        </h1>
        <div className="flex flex-col gap-1 rounded-card border border-line bg-surface p-5">
          <span className="text-ink-muted" data-testid="payee-paying">
            {t(locale, link.status === "paid" ? "payee.paidTo" : "payee.paying", {
              payee: link.payee_name,
              property: link.property,
            })}
          </span>
          <b className="type-h1">{amount}</b>
          {link.purpose === "rent" && link.pending && link.pending.electricity.length > 0 && (
            <ul data-testid="pay-parts" className="flex flex-col gap-1 text-ink-muted">
              <li>{t(locale, "pay.rentPart", { amount: formatPaise(link.pending.rent_paise) })}</li>
              {link.pending.electricity.map((e) => (
                <li key={e.month} className="flex items-baseline justify-between gap-3">
                  <span className="min-w-0 break-words">
                    {e.shared
                      ? t(locale, "pay.electricityShared", {
                          month: formatMonthName(locale, e.month),
                          units: e.units,
                          rate: formatPaise(e.unit_paise),
                          total: formatPaise(e.meter_paise),
                          days: e.days,
                          all: e.all_days,
                        })
                      : t(locale, "pay.electricityLine", {
                          month: formatMonthName(locale, e.month),
                          units: e.units,
                          rate: formatPaise(e.unit_paise),
                        })}
                  </span>
                  <span className="shrink-0 tabular-nums">{formatPaise(e.unpaid_paise)}</span>
                </li>
              ))}
            </ul>
          )}
          {link.status === "active" && (
            <span className="text-small text-ink-muted">
              {t(locale, "pay.validTill", { date: formatDayMonth(locale, link.expires_at) })}
            </span>
          )}
        </div>
        {link.status === "paid" ? (
          <div
            role="status"
            className="flex flex-col gap-2 rounded-card bg-available-bg p-5 text-available"
          >
            <b>{t(locale, "pay.paid", { number: link.receipt_number ?? "" })}</b>
            <a
              href={`/pay/${token}/receipt?language=${locale}`}
              className="flex min-h-11 items-center font-semibold"
            >
              {t(locale, "pay.receipt")}
            </a>
          </div>
        ) : link.status === "expired" ? (
          <LinkGone locale={locale} kind="expired" property={link.property} />
        ) : !link.online_available && !link.upi_offered ? (
          <p role="alert" className="rounded-card bg-warn-bg p-5 text-warn-text">
            {t(locale, "pay.unavailable")}
          </p>
        ) : (
          <>
            {link.order_status === "pending" && (
              <p className="rounded-card bg-surface-subtle p-4">{t(locale, "pay.inProgress")}</p>
            )}
            {link.upi_offered ? (
              <>
                {link.online_available && (
                  <PayButton
                    label={
                      <MethodLabel
                        icon="card"
                        title={t(locale, "upay.online")}
                        sub={t(locale, "upay.online.sub")}
                      />
                    }
                    start={start}
                    locale={locale}
                    className={methodCard}
                  />
                )}
                <Link
                  href={`/pay/${token}/upi?start=1&lang=${locale}`}
                  prefetch={false}
                  data-testid="pay-link-upi"
                  className={methodCard}
                >
                  <MethodLabel
                    icon="mobile"
                    title={t(locale, "upay.upi")}
                    sub={t(locale, "upay.upi.sub")}
                  />
                </Link>
              </>
            ) : (
              <>
                <PayButton
                  label={t(locale, "pay.button", { amount })}
                  start={start}
                  locale={locale}
                  className={primary}
                />
                <p className="text-small text-ink-muted">{t(locale, "pay.secure")}</p>
              </>
            )}
          </>
        )}
      </div>
    </PublicShell>
  );
}
