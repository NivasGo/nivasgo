import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/PasswordForms";
import { mobileLoginEnabled } from "@/lib/auth-options";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "password.forgot"), robots: { index: false, follow: false } };
}

/** "Forgot password?": a link to the email (or, while mobile login is on, a reset code to the mobile); the same
 * answer either way. */
export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ via?: string }>;
}) {
  const locale = await getLocale();
  const mobileLogin = await mobileLoginEnabled();
  const via = mobileLogin && (await searchParams).via === "mobile" ? "phone" : "email";
  return (
    <AuthShell
      locale={locale}
      title="password.reset"
      other={{
        question: mobileLogin ? "password.orMobile" : "password.remembered",
        href: "/login",
        text: "login",
      }}
    >
      <ForgotPasswordForm locale={locale} via={via} mobileLogin={mobileLogin} />
    </AuthShell>
  );
}
