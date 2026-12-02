import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell, safeNext, withNext } from "@/components/auth/AuthShell";
import { LoginForm } from "@/components/auth/LoginForm";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "login"), robots: { index: false, follow: false } };
}

/** Log in with a code to your mobile or email. No passwords (docs/adr/0022). */
export default async function LoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string }>;
}) {
  const locale = await getLocale();
  const next = safeNext((await searchParams).next);
  return (
    <AuthShell
      locale={locale}
      title="login.title"
      other={{ question: "login.noAccount", href: withNext("/signup", next), text: "signup" }}
    >
      <LoginForm locale={locale} next={next} />
    </AuthShell>
  );
}
