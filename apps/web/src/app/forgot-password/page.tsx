import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { ForgotPasswordForm } from "@/components/auth/PasswordForms";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "password.forgot"), robots: { index: false, follow: false } };
}

/** "Forgot password?": a reset code to the mobile, or a link to the email; the same answer either way. */
export default async function ForgotPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ via?: string }>;
}) {
  const locale = await getLocale();
  const via = (await searchParams).via === "email" ? "email" : "phone";
  return (
    <AuthShell
      locale={locale}
      title="password.reset"
      other={{ question: "password.orMobile", href: "/login", text: "login" }}
    >
      <ForgotPasswordForm locale={locale} via={via} />
    </AuthShell>
  );
}
