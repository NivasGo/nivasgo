import { t } from "@nivasgo/i18n";
import Link from "next/link";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export default async function NotFound() {
  const locale = await getLocale();
  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[560px] flex-col items-start gap-3 px-4 py-16">
        <h1 className="text-title font-bold">{t(locale, "notFound.title")}</h1>
        <p className="text-ink-700">{t(locale, "notFound.body")}</p>
        <Link
          href="/"
          className="flex h-11 items-center rounded-control bg-teal-700 px-5 font-semibold text-ground no-underline hover:text-ground"
        >
          {t(locale, "notFound.home")}
        </Link>
      </div>
    </PublicShell>
  );
}
