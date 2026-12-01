import Link from "next/link";
import { t } from "@nivasgo/i18n";
import { ApiStatus } from "@/components/ApiStatus";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { Logo } from "@/components/Logo";
import { getLocale } from "@/lib/locale";

// Shell only (no features yet). Layout and copy follow docs/design/screens/web/Home.dc.html.
export default async function HomePage() {
  const locale = await getLocale();
  const tr = (k: Parameters<typeof t>[1]) => t(locale, k);

  return (
    <>
      <header className="sticky top-0 z-10 border-b border-line bg-ground">
        <div className="mx-auto flex h-16 max-w-[1200px] items-center gap-5 px-4 sm:px-6">
          <Link href="/" className="no-underline">
            <Logo />
          </Link>
          <div className="ml-auto flex items-center gap-3">
            <LanguageSwitch current={locale} label={tr("language.switch")} />
            <Link
              href="/owner"
              className="hidden h-9 items-center rounded-control border border-teal-700 px-3.5 font-semibold text-teal-700 no-underline sm:flex"
            >
              {tr("listYourPg")}
            </Link>
            <span className="flex h-9 items-center rounded-control bg-teal-700 px-4 font-semibold text-ground">
              {tr("login")}
            </span>
          </div>
        </div>
      </header>

      <main>
        <section className="border-b border-[#E3EBE9] bg-[#F2F6F5]">
          <div className="mx-auto flex max-w-[1200px] flex-col gap-5 px-4 py-10 sm:px-6">
            <div>
              <h1 className="text-[26px] font-bold leading-tight tracking-[-0.02em] sm:text-display">
                {tr("home.title")}
              </h1>
              <p className="mt-1.5 text-[15px] text-[#4A4F57]">{tr("home.subtitle")}</p>
            </div>
            <form
              role="search"
              className="flex max-w-[900px] flex-col gap-2 rounded-card border border-line-input bg-ground p-2 shadow-[0_2px_10px_rgba(27,31,36,0.06)] sm:flex-row sm:items-center"
            >
              <label className="flex h-11 flex-1 items-center px-3">
                <span className="sr-only">{tr("home.searchPlaceholder")}</span>
                <input
                  type="search"
                  placeholder={tr("home.searchPlaceholder")}
                  className="flex-1 border-0 bg-transparent text-[15px] outline-none"
                />
              </label>
              <button
                type="button"
                className="h-11 rounded-control bg-teal-700 px-7 text-[15px] font-semibold text-ground"
              >
                {tr("search")}
              </button>
            </form>
            <ApiStatus locale={locale} />
          </div>
        </section>
      </main>

      <footer className="border-t border-line bg-ground-muted">
        <div className="mx-auto flex max-w-[1200px] justify-between px-4 py-5 text-caption text-ink-600 sm:px-6">
          <span>© 2026 NivasGo</span>
          <span>Hyderabad · Vijayawada</span>
        </div>
      </footer>
    </>
  );
}
