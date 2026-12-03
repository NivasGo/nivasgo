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

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "account.title"), robots: { index: false, follow: false } };
}

/** Account: my requests and reviews, and my data rights (DPDP Act): a copy, or erasure. */
export default async function AccountPage() {
  const locale = await getLocale();
  const city = await getCity();
  const user = await currentUser(WEB_SESSION);
  if (!user) redirect("/login?next=/account");
  const { data: requests } = await myDataRequests({ client: await sessionClient(WEB_SESSION) });
  const openErasure = requests?.find((r) => r.kind === "erasure" && r.status === "requested");
  const link =
    "flex min-h-11 items-center rounded-card-sm border border-line bg-ground px-4 text-ink-900 no-underline";

  return (
    <PublicShell locale={locale} city={city} tab="account" muted>
      <div className="mx-auto flex max-w-[720px] flex-col gap-5 px-4 py-6 sm:px-6">
        <h1 className="text-title font-bold">{t(locale, "account.title")}</h1>
        <p className="text-ink-700">
          {t(locale, "login.loggedInAs", { name: user.name ?? user.phone })}
        </p>
        <nav aria-label={t(locale, "account.title")} className="flex flex-col gap-2">
          <Link href="/bookings" className={link}>
            {t(locale, "bookingsAndVisits")}
          </Link>
          <Link href="/reviews" className={link}>
            {t(locale, "review.mine")}
          </Link>
          <Link href="/shortlist" className={link}>
            {t(locale, "nav.saved")}
          </Link>
        </nav>

        <ContactDetails
          locale={locale}
          phone={user.phone}
          email={user.email}
          emailVerified={user.email_verified}
          hasPassword={user.has_password}
        />
        <PasswordSettings locale={locale} phone={user.phone} hasPassword={user.has_password} />
        {user.mfa.optional && <Authenticator locale={locale} enrolled={user.mfa.enrolled} />}

        <section className="flex flex-col gap-3 rounded-card border border-line bg-ground p-5">
          <h2 className="text-[18px] font-bold">{t(locale, "account.data")}</h2>
          <p className="text-ink-700">{t(locale, "account.dataExplain")}</p>
          <a
            href="/account/data-export"
            download
            className="flex h-11 items-center self-start rounded-control border border-line-input px-4 text-ink-900 no-underline"
          >
            {t(locale, "account.download")}
          </a>
          {openErasure ? (
            <p role="status" className="rounded-card-sm bg-warn-bg p-3 text-warn-text">
              {t(locale, "account.erasePending", { date: formatDayMonth(openErasure.due_by) })}
            </p>
          ) : (
            <ErasureForm locale={locale} phone={user.phone} hasPassword={user.has_password} />
          )}
          {requests && requests.length > 0 && (
            <ul className="flex flex-col gap-2">
              {requests.map((r) => (
                <li key={r.id} className="rounded-card-sm bg-ground-muted p-3 text-caption">
                  <b>{t(locale, `account.req.${r.kind}` as MessageKey)}</b> ·{" "}
                  {formatDayMonth(r.requested_at)} ·{" "}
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
            className="flex h-11 items-center rounded-control border border-line-input px-4"
          >
            {t(locale, "logout")}
          </button>
        </form>
      </div>
    </PublicShell>
  );
}
