import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { LegalShell } from "@/components/LegalShell";
import { grievanceOfficer } from "@/lib/legal";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "legal.nav.grievance"),
    description: t(locale, "legal.grievance.intro"),
    alternates: { canonical: "/legal/grievance" },
  };
}

/** The Grievance officer (IT Rules 2021, DPDP Act 2023). Details come from the server's configuration. */
export default async function GrievancePage() {
  const locale = await getLocale();
  const city = await getCity();
  const o = grievanceOfficer();
  const rows = [
    { key: "legal.grievance.name", value: o.name },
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
      <dl
        className="grid grid-cols-[max-content_1fr] gap-x-4 gap-y-2"
        data-testid="grievance-officer"
      >
        {rows.map((r) => (
          <div key={r.key} className="contents">
            <dt className="font-semibold">{t(locale, r.key)}</dt>
            <dd className="break-words text-ink-muted">
              {!r.value ? (
                t(locale, "legal.grievance.notSet")
              ) : "href" in r && r.href ? (
                <a href={r.href} className="inline-flex min-h-11 items-center text-ink">
                  {r.value}
                </a>
              ) : (
                r.value
              )}
            </dd>
          </div>
        ))}
      </dl>
      <h2 className="text-body font-semibold">{t(locale, "legal.grievance.howTitle")}</h2>
      <p className="text-ink-muted">{t(locale, "legal.grievance.how")}</p>
      <h2 className="text-body font-semibold">{t(locale, "legal.grievance.timesTitle")}</h2>
      <p className="text-ink-muted">{t(locale, "legal.grievance.times")}</p>
    </LegalShell>
  );
}
