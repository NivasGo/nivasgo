import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { AuthShell, safeNext, withNext } from "@/components/auth/AuthShell";
import { LoginForm } from "@/components/auth/LoginForm";
import { mobileLoginEnabled } from "@/lib/auth-options";
import { getLocale } from "@/lib/locale";
import { turnstileSiteKey } from "@/lib/turnstile";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "login.ownerTitle"), robots: { index: false, follow: false } };
}

/** Owners, wardens and staff log in here (same accounts as tenants; the console checks the role). */
export default async function OwnerLoginPage({
  searchParams,
}: {
  searchParams: Promise<{ next?: string; as?: string }>;
}) {
  const locale = await getLocale();
  const mobileLogin = await mobileLoginEnabled();
  const params = await searchParams;
  const next = safeNext(params.next);
  // Opened a request link while signed in as someone else (lib/owner.ts): say who should log in.
  const asOwner = params.as === "owner" && next !== undefined;
  return (
    <AuthShell
      audience="owner"
      locale={locale}
      title="login.ownerTitle"
      other={{ question: "login.noAccount", href: withNext("/owner/signup", next), text: "signup" }}
    >
      {asOwner && (
        <p role="status" data-testid="login-as-owner" className="text-ink">
          {t(locale, "login.asOwnerForRequest")}
        </p>
      )}
      <LoginForm
        locale={locale}
        next={next}
        audience="owner"
        mobileLogin={mobileLogin}
        siteKey={turnstileSiteKey()}
      />
    </AuthShell>
  );
}
