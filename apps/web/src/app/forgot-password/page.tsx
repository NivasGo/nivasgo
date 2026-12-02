import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/PasswordForms";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "password.forgot"), robots: { index: false, follow: false } };
}

/** "Forgot password?": always "If there's an account, we've sent a link". */
export default async function ForgotPasswordPage() {
  const locale = await getLocale();
  return (
    <AuthShell
      locale={locale}
      title="password.reset"
      other={{ question: "password.orMobile", href: "/login", text: "login" }}
    >
      <ForgotPasswordForm locale={locale} />
    </AuthShell>
  );
}
