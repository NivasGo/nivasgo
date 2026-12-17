import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell } from "@/components/auth/AuthShell";
import { SignupForm } from "@/components/auth/SignupForm";
import { getLocale } from "@/lib/locale";
import { turnstileSiteKey } from "@/lib/turnstile";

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
      title="signup.ownerTitle"
      other={{
        question: "signup.haveAccount",
        href: "/owner/login?next=/list-your-pg",
        text: "login",
      }}
    >
      <SignupForm locale={locale} audience="owner" siteKey={turnstileSiteKey()} />
    </AuthShell>
  );
}
