import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { HaveAccount } from "@/components/auth/HaveAccount";
import { SignupForm } from "@/components/auth/SignupForm";
import { getLocale } from "@/lib/locale";
import { authSiteKey } from "@/lib/turnstile";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "signup.ownerTitle"), robots: { index: false, follow: false } };
}

/** Owner sign-up (from "List your PG"): name, mobile, email; then straight on to adding the PG. */
export default async function OwnerSignupPage() {
  const locale = await getLocale();
  return (
    <AuthShell
      audience="owner"
      locale={locale}
      title="signup.heading"
      panel="signup"
      footerOnLaptop={false}
      topRight={<HaveAccount locale={locale} href="/owner/login?next=/list-your-pg" />}
      footer={<HaveAccount locale={locale} href="/owner/login?next=/list-your-pg" phone />}
    >
      <SignupForm locale={locale} audience="owner" siteKey={authSiteKey()} />
    </AuthShell>
  );
}
