import { t } from "@nivasgo/i18n";
import { ApiStatus } from "@/components/ApiStatus";
import { EmailLoginForm } from "@/components/EmailLoginForm";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { ProtectedNote } from "@/components/Turnstile";
import { Logo } from "@/components/Logo";
import { getLocale } from "@/lib/locale";
import { authSiteKey } from "@/lib/turnstile";

// Step 1 of admin sign-in: email + password (docs/adr/0036 §3; never a mobile code). Step 2: TOTP, required for
// platform and authority roles in production (TOTP_REQUIRED=false turns it off on local and QA).
// Layout approved 2026-12-19: a dark page, the NivasGo Admin bar, one white card.
export default async function LoginPage() {
  const locale = await getLocale();
  // The public web app's origin (the same WEB_BASE_URL the API uses), read at request time.
  const siteKey = authSiteKey();
  const site = process.env.WEB_BASE_URL ?? "http://localhost:3100";
  return (
    <div className="flex min-h-dvh flex-col bg-ink text-surface">
      <header className="flex h-header items-center justify-between px-5 md:px-10">
        <div className="flex items-center gap-2.5">
          <Logo onDark height={28} />
          <span className="rounded-chip bg-on-ink-line px-2.5 py-0.5 text-small font-semibold">
            {t(locale, "admin.login.badge")}
          </span>
        </div>
        <LanguageSwitch current={locale} label={t(locale, "language.switch")} onDark />
      </header>
      <main id="main" className="flex flex-1 items-center justify-center px-5 pb-10 pt-4">
        <div className="flex w-full max-w-[27.5rem] flex-col gap-4 rounded-panel bg-surface p-6 text-ink shadow-card md:p-9">
          <div>
            <h1 className="type-h2">{t(locale, "admin.login.title")}</h1>
            <p className="text-ink-muted">{t(locale, "admin.login.sub")}</p>
          </div>
          <EmailLoginForm
            locale={locale}
            forgotHref={`${site}/forgot-password`}
            siteKey={siteKey}
          />
          <p className="flex gap-2.5 rounded-control bg-warn-bg px-3.5 py-3 text-warn-text">
            <svg
              width="18"
              height="18"
              viewBox="0 0 24 24"
              fill="none"
              stroke="currentColor"
              strokeWidth="2"
              aria-hidden="true"
              className="mt-1 shrink-0"
            >
              <circle cx="12" cy="12" r="9" />
              <path d="M12 8v5M12 16.5v.5" />
            </svg>
            <span>{t(locale, "admin.login.notice")}</span>
          </p>
          <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-1">
            {siteKey ? <ProtectedNote locale={locale} start /> : <span />}
            <ApiStatus locale={locale} />
          </div>
        </div>
      </main>
    </div>
  );
}
