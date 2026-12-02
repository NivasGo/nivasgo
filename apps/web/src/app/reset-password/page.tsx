import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { ResetPasswordForm } from "@/components/auth/PasswordForms";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "password.reset"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

/**
 * The link from a reset email (single use, 30 minutes). The server never reads the token: the form takes
 * it from the address bar, removes it from the URL and keeps it in memory until submit. No referrer is
 * sent from this page. The token is never logged.
 */
export default async function ResetPasswordPage() {
  const locale = await getLocale();
  return (
    <AuthShell locale={locale} title="password.reset">
      <ResetPasswordForm locale={locale} />
    </AuthShell>
  );
}
