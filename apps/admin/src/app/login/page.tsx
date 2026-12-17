import { t } from "@nivasgo/i18n";
import { AdminShell } from "@/components/AdminShell";
import { ApiStatus } from "@/components/ApiStatus";
import { EmailLoginForm } from "@/components/EmailLoginForm";
import { getLocale } from "@/lib/locale";
import { turnstileSiteKey } from "@/lib/turnstile";

// Step 1 of admin sign-in: email + password (docs/adr/0036 §3; never a mobile code). Step 2: TOTP, required for
// platform and authority roles in production (TOTP_REQUIRED=false turns it off on local and QA).
export default async function LoginPage() {
  const locale = await getLocale();
  // The public web app's origin (the same WEB_BASE_URL the API uses), read at request time.
  const site = process.env.WEB_BASE_URL ?? "http://localhost:3100";
  return (
    <AdminShell locale={locale}>
      <div className="mx-auto mt-6 w-full max-w-sm rounded-card border border-line bg-surface p-6">
        <h1 className="mb-5 type-h3">{t(locale, "admin.title")}</h1>
        <EmailLoginForm
          locale={locale}
          forgotHref={`${site}/forgot-password`}
          siteKey={turnstileSiteKey()}
        />
        <div className="mt-4">
          <ApiStatus locale={locale} />
        </div>
      </div>
    </AdminShell>
  );
}
