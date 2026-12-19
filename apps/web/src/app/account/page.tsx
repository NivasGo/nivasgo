import { myDataRequests } from "@nivasgo/api-client";
import { formatDayMonth, t, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { logoutAction } from "@/app/login/actions";
import { ErasureForm } from "@/components/ErasureForm";
import { Authenticator } from "@/components/auth/Authenticator";
import { ContactDetails } from "@/components/auth/ContactDetails";
import { PasswordSettings } from "@/components/auth/PasswordSettings";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";
import { mobileLoginEnabled } from "@/lib/auth-options";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "account.title"), robots: { index: false, follow: false } };
}

/** Account: my requests and reviews, and my data rights (DPDP Act): a copy, or erasure. */
export default async function AccountPage() {
  const locale = await getLocale();
  const city = await getCity();
  const user = await currentUser(WEB_SESSION);
  const mobileLogin = await mobileLoginEnabled();
  if (!user) redirect("/login?next=/account");
  const { data: requests } = await myDataRequests({ client: await sessionClient(WEB_SESSION) });
  const openErasure = requests?.find((r) => r.kind === "erasure" && r.status === "requested");
  const link =
    "flex min-h-11 items-center rounded-card border border-line bg-surface px-4 text-ink no-underline";

  return (
    <PublicShell locale={locale} city={city} tab="account" muted>
      <div className="mx-auto flex max-w-[45rem] flex-col gap-5 px-4 py-6 sm:px-6">
        <h1 className="type-h1">{t(locale, "account.title")}</h1>
        <p className="text-ink-muted">
          {t(locale, "login.loggedInAs", { name: user.name ?? user.phone })}
        </p>
        <nav aria-label={t(locale, "account.title")} className="flex flex-col gap-2">
          <Link href="/bookings" className={link}>
            {t(locale, "bookingsAndVisits")}
          </Link>
          <Link href="/complaints" className={link}>
            {t(locale, "cp.mine")}
          </Link>
          <Link href="/reviews" className={link}>
            {t(locale, "review.mine")}
          </Link>
          <Link href="/shortlist" className={link}>
            {t(locale, "nav.shortlist")}
          </Link>
        </nav>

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

        <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
          <h2 className="type-h3">{t(locale, "account.data")}</h2>
          <p className="text-ink-muted">{t(locale, "account.dataExplain")}</p>
          <a
            href="/account/data-export"
            download
            className="flex h-11 items-center self-start rounded-chip border border-line-input px-4 text-ink no-underline"
          >
            {t(locale, "account.download")}
          </a>
          {openErasure ? (
            <p role="status" className="rounded-card bg-warn-bg p-3 text-warn-text">
              {t(locale, "account.erasePending", {
                date: formatDayMonth(locale, openErasure.due_by),
              })}
            </p>
          ) : (
            <ErasureForm locale={locale} phone={user.phone} hasPassword={user.has_password} />
          )}
          {requests && requests.length > 0 && (
            <ul className="flex flex-col gap-2">
              {requests.map((r) => (
                <li key={r.id} className="rounded-card bg-surface-subtle p-3 text-small">
                  <b>{t(locale, `account.req.${r.kind}` as MessageKey)}</b> ·{" "}
                  {formatDayMonth(locale, r.requested_at)} ·{" "}
                  {t(locale, `account.status.${r.status}` as MessageKey)}
                  {r.outcome && r.kind === "erasure" && <span className="block">{r.outcome}</span>}
                </li>
              ))}
            </ul>
          )}
        </section>

        <form action={logoutAction}>
          <button
            type="submit"
            className="flex h-11 items-center rounded-chip border border-line-input px-4"
          >
            {t(locale, "logout")}
          </button>
        </form>
      </div>
    </PublicShell>
  );
}
