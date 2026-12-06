import { t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, hasRole } from "@nivasgo/web-session";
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
  // An owner, warden or staff member goes on to the owner console's Account page, not the tenant one.
  const user = await currentUser(WEB_SESSION);
  const accountHref =
    user && hasRole(user, "owner", "warden", "staff") ? "/owner/account" : "/account";
  return (
    <AuthShell locale={locale} title="email.verifyTitle">
      <VerifyEmailLink locale={locale} token={token ?? ""} accountHref={accountHref} />
    </AuthShell>
  );
}
