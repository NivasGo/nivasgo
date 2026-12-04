import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { PublicShell } from "@/components/PublicShell";
import { WaitlistConfirm } from "@/components/WaitlistConfirm";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "app.confirm.title"), robots: { index: false, follow: false } };
}

/**
 * The link in the owner-app waitlist email. Confirming takes a press of the button (a server action), not just
 * opening the page, so link scanners in mail systems cannot confirm on someone's behalf.
 */
export default async function AppWaitlistConfirmPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const [locale, city] = await Promise.all([getLocale(), getCity()]);
  const token = (await searchParams).token ?? "";
  return (
    <PublicShell locale={locale} city={city}>
      <section className="page flex max-w-[46rem] flex-col gap-4 py-10 md:py-14">
        <h1 className="type-h1">{t(locale, "app.confirm.title")}</h1>
        <WaitlistConfirm locale={locale} token={/^[\w-]{20,100}$/.test(token) ? token : ""} />
      </section>
    </PublicShell>
  );
}
