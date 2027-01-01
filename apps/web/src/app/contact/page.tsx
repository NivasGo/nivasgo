import { COMPANY, t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { WEB_SESSION, currentUser } from "@nivasgo/web-session";
import { ContactForm } from "@/components/ContactForm";
import { Icon } from "@/components/icons";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getCity, supportLine } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "contact.title"),
    description: t(locale, "contact.lead"),
    alternates: { canonical: "/contact" },
  };
}

/**
 * Contact us (section 3b): "Write to us" (a ticket for the support team, acknowledged with its number),
 * "Call or WhatsApp" (from config; "Coming soon" until set, never a made-up number), the grievance officer, and
 * the support mailbox.
 */
export default async function ContactPage() {
  const locale = await getLocale();
  const city = await getCity();
  const line = supportLine();
  // "Or write to {email}." with the address as a link: the words either side of it.
  const orEmail = t(locale, "contact.orEmail", { email: "\u0000" }).split("\u0000");
  const card = "flex flex-col gap-4 rounded-panel border border-line bg-surface p-6 md:p-8";
  return (
    <PublicShell locale={locale} city={city} muted>
      <div className="page flex flex-col gap-8 py-10 md:py-14">
        <header className="flex max-w-[46rem] flex-col gap-3">
          <h1 className="type-h1">{t(locale, "contact.title")}</h1>
          <p className="text-lead text-ink-muted">{t(locale, "contact.lead")}</p>
        </header>
        <div className="grid items-start gap-6 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)]">
          <section aria-labelledby="write-h" className={card}>
            <h2 id="write-h" className="type-h2">
              {t(locale, "contact.write.title")}
            </h2>
            <ContactForm
              locale={locale}
              siteKey={(await currentUser(WEB_SESSION)) ? null : turnstileSiteKey()}
            />
            <p className="text-ink-muted">
              {orEmail[0]}
              <a
                href={`mailto:${COMPANY.email}`}
                className="inline-flex min-h-11 items-center break-all text-ink"
              >
                {COMPANY.email}
              </a>
              {orEmail[1]}
            </p>
          </section>
          <div className="flex flex-col gap-6">
            <section aria-labelledby="call-h" className={card}>
              <div className="flex items-center gap-3">
                <span className="flex size-11 items-center justify-center rounded-control bg-accent-tint text-accent">
                  <Icon name="phone" size={22} />
                </span>
                <h2 id="call-h" className="type-h3">
                  {t(locale, "contact.call.title")}
                </h2>
              </div>
              {line.phone || line.whatsapp ? (
                <div className="flex flex-col gap-2">
                  {line.phone && (
                    <a
                      href={`tel:${line.phone}`}
                      className="flex min-h-11 items-center font-semibold"
                    >
                      {t(locale, "contact.call.phone", { n: line.phone })}
                    </a>
                  )}
                  {line.whatsapp && (
                    <a
                      href={`https://wa.me/${line.whatsapp.replace(/\D/g, "")}`}
                      rel="noopener noreferrer"
                      className="flex min-h-11 items-center font-semibold"
                    >
                      {t(locale, "contact.call.wa", { n: line.whatsapp })}
                    </a>
                  )}
                  {line.hours && (
                    <p className="text-ink-muted">
                      {t(locale, "contact.call.hours", { hours: line.hours })}
                    </p>
                  )}
                </div>
              ) : (
                <p className="text-ink-muted">{t(locale, "contact.call.soon")}</p>
              )}
            </section>
            <section aria-labelledby="grievance-h" className={card}>
              <div className="flex items-center gap-3">
                <span className="flex size-11 items-center justify-center rounded-control bg-accent-tint text-accent">
                  <Icon name="warden" size={22} />
                </span>
                <h2 id="grievance-h" className="type-h3">
                  {t(locale, "legal.nav.grievance")}
                </h2>
              </div>
              <p className="text-ink-muted">{t(locale, "contact.grievance.text")}</p>
              <Link
                href="/legal/grievance"
                className="flex h-12 items-center self-start rounded-chip border border-line-input px-5 font-semibold text-ink no-underline hover:bg-surface-subtle"
              >
                {t(locale, "contact.grievance.cta")}
              </Link>
            </section>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
