import { COMPANY, GRIEVANCE_OFFICER, t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { WEB_SESSION, currentUser } from "@nivasgo/web-session";
import { ContactForm } from "@/components/ContactForm";
import { Icon } from "@/components/icons";
import { LegalShell } from "@/components/LegalShell";
import { getLocale } from "@/lib/locale";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getCity } from "@/lib/site";

export async function generateMetadata() {
  const locale = await getLocale();
  return {
    title: t(locale, "legal.nav.grievance"),
    description: t(locale, "legal.grievance.intro"),
    alternates: { canonical: "/legal/grievance" },
  } satisfies Metadata;
}

/**
 * Grievance officer (IT Rules 2021, DPDP Act 2023): name, designation and email (@nivasgo/i18n GRIEVANCE_OFFICER;
 * no personal phone number), how to complain, the complaint form (a ticket with topic "grievance") and the
 * response times: acknowledged within 24 hours, resolved within 15 days.
 */
export default async function GrievancePage() {
  const locale = await getLocale();
  const city = await getCity();
  const o = GRIEVANCE_OFFICER;
  const company = COMPANY.legalName;
  const rows = [
    { key: "legal.grievance.name", value: o.name },
    {
      key: "legal.grievance.designation",
      value: t(locale, "legal.grievance.designationValue", { company }),
    },
    { key: "legal.grievance.email", value: o.email, href: `mailto:${o.email}` },
    { key: "legal.grievance.address", value: COMPANY.address },
  ] as const;
  return (
    <LegalShell
      locale={locale}
      city={city}
      active="/legal/grievance"
      title={t(locale, "legal.nav.grievance")}
    >
      <p className="text-ink-muted">{t(locale, "legal.grievance.intro")}</p>
      <section
        aria-labelledby="officer-h"
        data-testid="grievance-officer"
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5"
      >
        <div className="flex items-center gap-3">
          <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
            <Icon name="warden" size={22} />
          </span>
          <h2 id="officer-h" className="type-h3">
            {t(locale, "legal.grievance.cardTitle")}
          </h2>
        </div>
        <dl className="grid grid-cols-1 gap-x-4 sm:grid-cols-[max-content_minmax(0,1fr)]">
          {rows
            .filter((r) => r.value)
            .map((r) => (
              <div key={r.key} className="contents">
                <dt className="pt-2 font-semibold sm:flex sm:min-h-11 sm:items-center sm:pt-0">
                  {t(locale, r.key)}
                </dt>
                <dd className="flex min-h-11 items-center break-words text-ink-muted">
                  {"href" in r ? (
                    <a
                      href={r.href}
                      className="inline-flex min-h-11 items-center break-all text-ink"
                    >
                      {r.value}
                    </a>
                  ) : (
                    r.value
                  )}
                </dd>
              </div>
            ))}
        </dl>
      </section>
      <section id="times" aria-labelledby="times-h" className="flex flex-col gap-2">
        <h2 id="times-h" className="type-h3">
          {t(locale, "legal.grievance.timesTitle")}
        </h2>
        <p>{t(locale, "legal.grievance.times")}</p>
      </section>
      <section id="when" aria-labelledby="when-h" className="flex flex-col gap-2">
        <h2 id="when-h" className="type-h3">
          {t(locale, "legal.grievance.whenTitle")}
        </h2>
        <p>{t(locale, "legal.grievance.how", { email: o.email })}</p>
      </section>
      <section
        id="complaint"
        aria-labelledby="complaint-h"
        className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5"
      >
        <h2 id="complaint-h" className="type-h3">
          {t(locale, "grievance.form.title")}
        </h2>
        <ContactForm
          locale={locale}
          grievance
          siteKey={(await currentUser(WEB_SESSION)) ? null : turnstileSiteKey()}
        />
      </section>
    </LegalShell>
  );
}
