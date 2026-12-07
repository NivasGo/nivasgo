import { t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AuthShell, safeNext, withNext } from "@/components/auth/AuthShell";
import { VerifyAuthenticator } from "@/components/auth/Authenticator";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "mfa.verifyTitle"), robots: { index: false, follow: false } };
}

/** Second step for owners, wardens and staff who added an authenticator app (Account). */
export default async function OwnerVerifyPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const locale = await getLocale();
  const next = safeNext((await searchParams).next) ?? "/owner";
  const user = await currentUser(WEB_SESSION);
  if (!user) redirect(withNext("/owner/login", next));
  if (!user.mfa.required || user.mfa.satisfied) redirect(next);
  return (
    <AuthShell audience="owner" locale={locale} title="mfa.verifyTitle">
      <p className="mb-4 text-ink-muted">{t(locale, "owner.verify.help")}</p>
      <VerifyAuthenticator locale={locale} next={next} />
    </AuthShell>
  );
}
