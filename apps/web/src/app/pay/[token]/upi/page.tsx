import { getPayLink, payDepositByUpi, payRentByUpi, problemCode } from "@nivasgo/api-client";
import { errorMessage, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PublicShell } from "@/components/PublicShell";
import { liveClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "upay.upi"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/**
 * "Pay by UPI" from a pay link. The owner's UPI ID is shown only to a logged-in resident, so this page sends a
 * visitor to log in first and then opens their rent or deposit payment by UPI (the same order every time).
 */
export default async function PayLinkUpiPage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  if (!/^[A-Za-z0-9_-]{16,64}$/.test(token)) notFound();
  if (!(await currentUser(WEB_SESSION)))
    redirect(`/login?next=${encodeURIComponent(`/pay/${token}/upi`)}`);
  const locale = await getLocale();
  const link = (await getPayLink({ client: await liveClient(), path: { token } })).data;
  if (!link) notFound();
  const client = await sessionClient(WEB_SESSION);
  const { data, error } =
    link.purpose === "deposit"
      ? await payDepositByUpi({ client, body: {} })
      : await payRentByUpi({ client, body: {} });
  if (data) redirect(`/payment/upi/${data.ref}`);
  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[30rem] flex-col gap-4 px-4 py-10">
        <h1 className="type-h1">{t(locale, "upay.upi")}</h1>
        <p role="alert" className="rounded-card bg-warn-bg p-5 text-warn-text">
          {errorMessage(locale, problemCode(error))}
        </p>
        <Link href={`/pay/${token}`} className="flex min-h-11 items-center">
          {t(locale, link.purpose === "deposit" ? "pay.titleDeposit" : "pay.title")}
        </Link>
      </div>
    </PublicShell>
  );
}
