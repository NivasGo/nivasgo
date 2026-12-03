import { t } from "@nivasgo/i18n";
import Link from "next/link";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export default async function NotFound() {
  const locale = await getLocale();
  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[35rem] flex-col items-start gap-3 px-4 py-16">
        <h1 className="type-h1">{t(locale, "notFound.title")}</h1>
        <p className="text-ink-muted">{t(locale, "notFound.body")}</p>
        <Link
          href="/"
          className="flex h-11 items-center rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
        >
          {t(locale, "notFound.home")}
        </Link>
      </div>
    </PublicShell>
  );
}
