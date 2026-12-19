import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell, safeNext, withNext } from "@/components/auth/AuthShell";
import { LoginFooter } from "@/components/auth/LoginFooter";
import { LoginForm } from "@/components/auth/LoginForm";
import { mobileLoginEnabled } from "@/lib/auth-options";
import { getLocale } from "@/lib/locale";
import { authSiteKey } from "@/lib/turnstile";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "login"), robots: { index: false, follow: false } };
}

/** Log in with email + password; mobile login only while it is switched on (docs/adr/0036). */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const locale = await getLocale();
  const mobileLogin = await mobileLoginEnabled();
  const next = safeNext((await searchParams).next);
  return (
    <AuthShell
      locale={locale}
      title="login.welcome"
      subtitle="login.welcomeText"
      phoneSubtitle="login.welcomeShort"
      footer={
        <LoginFooter
          locale={locale}
          signupHref={withNext("/signup", next)}
          listHref="/owner/signup"
        />
      }
    >
      <LoginForm locale={locale} next={next} mobileLogin={mobileLogin} siteKey={authSiteKey()} />
    </AuthShell>
  );
}
