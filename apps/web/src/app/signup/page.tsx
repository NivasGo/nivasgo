import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell, safeNext, withNext } from "@/components/auth/AuthShell";
import { HaveAccount } from "@/components/auth/HaveAccount";
import { SignupForm } from "@/components/auth/SignupForm";
import { getLocale } from "@/lib/locale";
import { authSiteKey } from "@/lib/turnstile";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "signup"), robots: { index: false, follow: false } };
}

/** Sign up: name, mobile (verified with a code here), email (verify now or later). */
export default async function SignupPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const locale = await getLocale();
  const next = safeNext((await searchParams).next);
  return (
    <AuthShell
      locale={locale}
      title="signup.heading"
      panel="signup"
      footerOnLaptop={false}
      topRight={<HaveAccount locale={locale} href={withNext("/login", next)} />}
      footer={<HaveAccount locale={locale} href={withNext("/login", next)} phone />}
    >
      <SignupForm locale={locale} next={next} siteKey={authSiteKey()} />
    </AuthShell>
  );
}
