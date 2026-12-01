import { t } from "@nivasgo/i18n";
import { ApiStatus } from "@/components/ApiStatus";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { getLocale } from "@/lib/locale";

// Login shell only. Real sign-in (with mandatory TOTP) is a later milestone; inputs are disabled.
export default async function LoginPage() {
  const locale = await getLocale();
  const tr = (k: Parameters<typeof t>[1]) => t(locale, k);

  return (
    <div className="flex min-h-dvh flex-col md:flex-row">
      <aside className="flex items-center gap-2 bg-admin-ink p-5 text-ground md:w-64 md:items-start">
        <span className="size-7 rounded-control bg-teal-700" aria-hidden />
        <b className="text-[18px]">NivasGo</b>
        <span className="text-[11px] text-[#A9AEB6]">Admin</span>
      </aside>

      <main className="flex flex-1 items-center justify-center p-4">
        <div className="w-full max-w-sm rounded-card border border-line bg-ground p-6 shadow-[0_4px_16px_rgba(27,31,36,0.06)]">
          <div className="flex items-start justify-between gap-3">
            <h1 className="text-[22px] font-bold leading-tight">{tr("admin.title")}</h1>
            <LanguageSwitch current={locale} label={tr("language.switch")} />
          </div>

          <form className="mt-5 flex flex-col gap-3" aria-describedby="login-not-yet">
            <label className="flex flex-col gap-1 text-caption font-medium text-[#4A4F57]">
              {tr("admin.email")}
              <input
                type="email"
                disabled
                autoComplete="username"
                className="h-10 rounded-control border border-line-input px-2.5 text-body text-ink-900 disabled:bg-ground-muted"
              />
            </label>
            <label className="flex flex-col gap-1 text-caption font-medium text-[#4A4F57]">
              {tr("admin.password")}
              <input
                type="password"
                disabled
                autoComplete="current-password"
                className="h-10 rounded-control border border-line-input px-2.5 text-body text-ink-900 disabled:bg-ground-muted"
              />
            </label>
            <button
              type="button"
              disabled
              className="mt-1 h-11 rounded-control bg-teal-700 font-semibold text-ground disabled:opacity-60"
            >
              {tr("admin.signIn")}
            </button>
            <p id="login-not-yet" className="text-caption text-ink-600">
              {tr("login.notYet")}
            </p>
          </form>

          <p className="mt-4 rounded-control bg-warn-bg px-3 py-2 text-caption text-warn-text">
            {tr("admin.loggedNotice")}
          </p>
          <div className="mt-4">
            <ApiStatus locale={locale} />
          </div>
        </div>
      </main>
    </div>
  );
}
