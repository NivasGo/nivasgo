import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { ResetPasswordForm } from "@/components/auth/PasswordForms";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "password.reset"), robots: { index: false, follow: false } };
}

/** The link from a reset email (single use, 30 minutes). The token is never logged. */
export default async function ResetPasswordPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const locale = await getLocale();
  const { token } = await searchParams;
  return (
    <AuthShell locale={locale} title="password.reset">
      <ResetPasswordForm locale={locale} token={token ?? ""} />
    </AuthShell>
  );
}
