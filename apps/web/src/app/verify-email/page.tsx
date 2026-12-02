import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { VerifyEmailLink } from "@/components/auth/VerifyEmailLink";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "email.verifyTitle"), robots: { index: false, follow: false } };
}

/**
 * The link in a "verify your email" message. The token is used only when the person presses the
 * button (mail scanners that open links must not use it up), and it is never logged.
 */
export default async function VerifyEmailPage({
  searchParams,
}: {
  searchParams: Promise<{ token?: string }>;
}) {
  const locale = await getLocale();
  const { token } = await searchParams;
  return (
    <AuthShell locale={locale} title="email.verifyTitle">
      <VerifyEmailLink locale={locale} token={token ?? ""} />
    </AuthShell>
  );
}
