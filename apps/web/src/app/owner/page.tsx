import type { Metadata } from "next";
import { t } from "@nivasgo/i18n";
import { ApiStatus } from "@/components/ApiStatus";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { getLocale } from "@/lib/locale";

export const metadata: Metadata = { title: "NivasGo Owner", robots: { index: false } };

// Owner console placeholder. Chrome follows docs/design/screens/owner/Dashboard.dc.html.
export default async function OwnerPage() {
  const locale = await getLocale();
  return (
    <div className="flex min-h-dvh flex-col bg-[#F6F5F1] md:flex-row">
      <nav aria-label="Owner console" className="bg-teal-900 p-5 text-[#DCE9E6] md:w-60">
        <div className="flex items-center gap-2">
          <span className="size-7 rounded-control bg-[#F2B35E]" aria-hidden />
          <b className="text-[18px] text-ground">NivasGo</b>
          <span className="text-[11px] text-[#9FC2BC]">Owner</span>
        </div>
      </nav>
      <main className="flex flex-1 flex-col gap-4 p-6 md:p-8">
        <div className="flex items-center justify-between gap-3">
          <h1 className="text-[22px] font-bold">{t(locale, "owner.title")}</h1>
          <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
        </div>
        <ApiStatus locale={locale} />
      </main>
    </div>
  );
}
