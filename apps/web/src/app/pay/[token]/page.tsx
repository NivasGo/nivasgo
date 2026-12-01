import { getPayLink } from "@nivasgo/api-client";
import { formatDayMonth, formatPaise, t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { notFound } from "next/navigation";
import { startLinkAction } from "@/app/payment/actions";
import { PayButton } from "@/components/PayButton";
import { PublicShell } from "@/components/PublicShell";
import { liveClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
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
  "flex h-12 w-full items-center justify-center rounded-control bg-teal-700 px-5 text-[16px] font-semibold text-ground disabled:opacity-60";

/** A resident's pay link from SMS/WhatsApp. No login; shows the PG and the amount, nothing personal. */
export default async function PayLinkPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) notFound();
  const { data: link } = await getPayLink({ client: liveClient(), path: { token } });
  if (!link) notFound();
  const locale = await getLocale();
  const amount = formatPaise(link.amount_paise);
  const start = async () => {
    "use server";
    return startLinkAction(token);
  };

  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[480px] flex-col gap-4 px-4 py-10">
        <h1 className="text-title font-bold">
          {t(locale, link.purpose === "rent" ? "pay.title" : "pay.titleDeposit")}
        </h1>
        <div className="flex flex-col gap-1 rounded-card border border-line bg-ground p-5">
          <span className="text-ink-600">{link.property}</span>
          <b className="text-[28px] leading-tight">{amount}</b>
          {link.status === "active" && (
            <span className="text-caption text-ink-600">
              {t(locale, "pay.validTill", { date: formatDayMonth(link.expires_at) })}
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
        ) : link.status !== "active" ? (
          <p role="alert" className="rounded-card bg-warn-bg p-5 text-warn-text">
            {t(locale, link.status === "expired" ? "pay.expired" : "pay.replaced")}
          </p>
        ) : !link.online_available ? (
          <p role="alert" className="rounded-card bg-warn-bg p-5 text-warn-text">
            {t(locale, "pay.unavailable")}
          </p>
        ) : (
          <>
            {link.order_status === "pending" && (
              <p className="rounded-card bg-ground-muted p-4">{t(locale, "pay.inProgress")}</p>
            )}
            <PayButton
              label={t(locale, "pay.button", { amount })}
              start={start}
              locale={locale}
              className={primary}
            />
            <p className="text-caption text-ink-600">{t(locale, "pay.secure")}</p>
          </>
        )}
      </div>
    </PublicShell>
  );
}
