import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { logoutAction } from "@/app/login/actions";
import { Authenticator } from "@/components/auth/Authenticator";
import { ContactDetails } from "@/components/auth/ContactDetails";
import { PasswordSettings } from "@/components/auth/PasswordSettings";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";
import { mobileLoginEnabled } from "@/lib/auth-options";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "account.title"), robots: { index: false, follow: false } };
}

/**
 * The owner console's own Account page (2026-12-05): contact details, set or change the password and the
 * authenticator app, inside the owner console (owner nav) instead of the tenant /account. Same components
 * and server actions as /account; every owner, warden and staff member may open it.
 */
export default async function OwnerAccountPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/account");
  const user = ctx.user;
  const mobileLogin = await mobileLoginEnabled();
  return (
    <OwnerShell ctx={ctx} locale={locale} active="account">
      <PageHeader
        title={t(locale, "account.title")}
        sub={t(locale, "login.loggedInAs", { name: user.name ?? user.phone })}
      />
      <div className="flex max-w-[45rem] flex-col gap-5">
        <ContactDetails
          locale={locale}
          phone={user.phone}
          phoneVerified={user.phone_verified}
          email={user.email}
          emailVerified={user.email_verified}
          hasPassword={user.has_password}
          mobileLogin={mobileLogin}
        />
        <PasswordSettings
          locale={locale}
          phone={user.phone}
          hasPassword={user.has_password}
          mobileLogin={mobileLogin}
        />
        {user.mfa.optional && <Authenticator locale={locale} enrolled={user.mfa.enrolled} />}
        {/* Phones: the sidebar's Log out is hidden, and staff have no More screen (Srini, 2026-12-07). */}
        <form action={logoutAction} className="md:hidden">
          <button
            type="submit"
            className="min-h-12 w-full rounded-chip border border-line-input px-3 font-medium text-ink hover:bg-surface-subtle"
          >
            {t(locale, "logout")}
          </button>
        </form>
      </div>
    </OwnerShell>
  );
}
