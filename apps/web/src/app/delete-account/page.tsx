import { t, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { LegalShell } from "@/components/LegalShell";
import { grievanceOfficer } from "@/lib/legal";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "deleteAccount.title"),
    description: t(locale, "deleteAccount.lead"),
    alternates: { canonical: "/delete-account" },
  };
}

const STEPS = [1, 2, 3, 4] as const;

/**
 * How to delete your account and data, readable without the app or an account (Google Play requires a public
 * URL). What is erased and what is kept follow apps/api/app/privacy.py and retention.py; the way to ask is the
 * same as in the app (Account, Your data). The contact email is the Grievance officer's, from config; unset, only
 * the Contact us page is offered (never a made-up address).
 */
export default async function DeleteAccountPage() {
  const locale = await getLocale();
  const city = await getCity();
  const { email } = grievanceOfficer();
  const k = (s: string) => t(locale, `deleteAccount.${s}` as MessageKey);
  const section = "flex flex-col gap-2";
  return (
    <LegalShell
      locale={locale}
      city={city}
      active="/delete-account"
      title={t(locale, "deleteAccount.title")}
    >
      <p className="text-lead text-ink-muted">{k("lead")}</p>
      <section aria-labelledby="erased-h" className={section}>
        <h2 id="erased-h" className="type-h3">
          {k("erased.h")}
        </h2>
        <p>{k("erased.p")}</p>
      </section>
      <section aria-labelledby="kept-h" className={section}>
        <h2 id="kept-h" className="type-h3">
          {k("kept.h")}
        </h2>
        <p>{k("kept.p1")}</p>
        <p>{k("kept.p2")}</p>
      </section>
      <section aria-labelledby="how-h" className={section}>
        <h2 id="how-h" className="type-h3">
          {k("how.h")}
        </h2>
        <ol className="flex list-decimal flex-col gap-1 pl-6">
          {STEPS.map((n) => (
            <li key={n}>{k(`how.${n}`)}</li>
          ))}
        </ol>
        <p>
          <Link
            href="/account"
            className="inline-flex min-h-11 items-center font-semibold text-accent-text"
          >
            {t(locale, "account.data")}
          </Link>
        </p>
      </section>
      <section aria-labelledby="wait-h" className={section}>
        <h2 id="wait-h" className="type-h3">
          {k("wait.h")}
        </h2>
        <p>{k("wait.p")}</p>
      </section>
      <section aria-labelledby="help-h" className={section}>
        <h2 id="help-h" className="type-h3">
          {k("help.h")}
        </h2>
        <p>{k("help.p")}</p>
        {email && (
          <p>
            <a href={`mailto:${email}`} className="font-semibold text-accent-text">
              {t(locale, "deleteAccount.help.email", { email })}
            </a>
          </p>
        )}
        <p>
          <Link
            href="/contact"
            className="inline-flex min-h-11 items-center font-semibold text-accent-text"
          >
            {k("help.contact")}
          </Link>
        </p>
      </section>
    </LegalShell>
  );
}
