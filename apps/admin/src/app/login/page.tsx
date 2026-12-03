import { t } from "@nivasgo/i18n";
import { AdminShell } from "@/components/AdminShell";
import { ApiStatus } from "@/components/ApiStatus";
import { OtpLoginForm } from "@/components/OtpLoginForm";
import { getLocale } from "@/lib/locale";

// Step 1 of admin sign-in: phone OTP. Step 2 (TOTP) is required for every admin account.
export default async function LoginPage() {
  const locale = await getLocale();
  return (
    <AdminShell locale={locale}>
      <div className="mx-auto mt-6 w-full max-w-sm rounded-card border border-line bg-surface p-6">
        <h1 className="mb-5 type-h3">{t(locale, "admin.title")}</h1>
        <OtpLoginForm locale={locale} />
        <div className="mt-4">
          <ApiStatus locale={locale} />
        </div>
      </div>
    </AdminShell>
  );
}
