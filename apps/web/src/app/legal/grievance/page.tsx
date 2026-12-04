import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { WEB_SESSION, currentUser } from "@nivasgo/web-session";
import { ContactForm } from "@/components/ContactForm";
import { Icon } from "@/components/icons";
import { LegalShell } from "@/components/LegalShell";
import { grievanceOfficer } from "@/lib/legal";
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
 * Grievance officer (section 3g): a card with the officer's name, email, phone and hours from config. Until
 * they are set: "Being appointed. Write to us through Contact us meanwhile" (never a made-up name). Response
 * timelines are marked "to confirm with counsel". The complaint form makes a ticket with topic "grievance".
 */
export default async function GrievancePage() {
  const locale = await getLocale();
  const city = await getCity();
  const o = grievanceOfficer();
  const rows = [
    {
      key: "legal.grievance.email",
      value: o.email,
      href: o.email ? `mailto:${o.email}` : undefined,
    },
    { key: "legal.grievance.phone", value: o.phone, href: o.phone ? `tel:${o.phone}` : undefined },
    { key: "legal.grievance.address", value: o.address },
    { key: "legal.grievance.hours", value: o.hours },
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
          <div className="flex flex-col">
            <h2 id="officer-h" className="type-h3">
              {o.name || t(locale, "legal.grievance.cardTitle")}
            </h2>
            {o.name && (
              <span className="text-small text-ink-muted">
                {t(locale, "legal.grievance.cardTitle")}
              </span>
            )}
          </div>
        </div>
        {o.name ? (
          <dl className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-1">
            {rows
              .filter((r) => r.value)
              .map((r) => (
                <div key={r.key} className="contents">
                  <dt className="flex min-h-11 items-center font-semibold">{t(locale, r.key)}</dt>
                  <dd className="flex min-h-11 items-center break-words text-ink-muted">
                    {"href" in r && r.href ? (
                      <a href={r.href} className="text-ink">
                        {r.value}
                      </a>
                    ) : (
                      r.value
                    )}
                  </dd>
                </div>
              ))}
          </dl>
        ) : (
          <p className="flex flex-wrap items-center gap-x-2 text-ink-muted">
            {t(locale, "legal.grievance.appointing")}
            <Link href="/contact" className="inline-flex min-h-11 items-center font-semibold">
              {t(locale, "footer.contact")} →
            </Link>
          </p>
        )}
      </section>
      <section id="when" aria-labelledby="when-h" className="flex flex-col gap-2">
        <h2 id="when-h" className="type-h3">
          {t(locale, "legal.grievance.whenTitle")}
        </h2>
        <p>{t(locale, "legal.grievance.how")}</p>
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
      <section id="times" aria-labelledby="times-h" className="flex flex-col gap-2">
        <h2 id="times-h" className="flex flex-wrap items-center gap-2 type-h3">
          {t(locale, "legal.grievance.timesTitle")}
          <span className="rounded-chip bg-warn-bg px-2.5 py-1 text-label text-warn-text">
            {t(locale, "legal.grievance.toConfirm")}
          </span>
        </h2>
        <p>{t(locale, "legal.grievance.times")}</p>
      </section>
    </LegalShell>
  );
}
