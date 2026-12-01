import { t, type Locale } from "@nivasgo/i18n";
import type { ReactNode } from "react";
import { LanguageSwitch } from "./LanguageSwitch";

/** Admin chrome: admin-ink sidebar (docs/design tokens), "viewing is logged" notice on every page. */
export function AdminShell({ locale, children }: { locale: Locale; children: ReactNode }) {
  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="flex items-center gap-2 bg-admin-ink p-5 text-ground md:w-64 md:flex-col md:items-start">
        <div className="flex items-center gap-2">
          <span className="size-7 rounded-control bg-teal-700" aria-hidden />
          <b className="text-[18px]">NivasGo</b>
          <span className="text-[11px] text-[#A9AEB6]">Admin</span>
        </div>
      </aside>
      <main className="flex flex-1 flex-col gap-4 p-4 md:p-8">
        <div className="flex items-center justify-between gap-3">
          <p className="rounded-control bg-warn-bg px-3 py-2 text-caption text-warn-text">
            {t(locale, "admin.loggedNotice")}
          </p>
          <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
        </div>
        {children}
      </main>
    </div>
  );
}
