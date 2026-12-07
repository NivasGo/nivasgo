import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell, safeNext, withNext } from "@/components/auth/AuthShell";
import { LoginForm } from "@/components/auth/LoginForm";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "login.ownerTitle"), robots: { index: false, follow: false } };
}

/** Owners, wardens and staff log in here (same accounts as tenants; the console checks the role). */
export default async function OwnerLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const locale = await getLocale();
  const next = safeNext((await searchParams).next);
  return (
    <AuthShell
      audience="owner"
      locale={locale}
      title="login.ownerTitle"
      other={{ question: "login.noAccount", href: withNext("/owner/signup", next), text: "signup" }}
    >
      <LoginForm locale={locale} next={next} audience="owner" />
    </AuthShell>
  );
}
