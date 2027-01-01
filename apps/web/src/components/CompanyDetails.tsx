import { COMPANY, t, type Locale } from "@nivasgo/i18n";

/**
 * Who runs NivasGo (operator and data fiduciary): company name, CIN, registered office and email, from
 * @nivasgo/i18n COMPANY. A detail that isn't set yet is left out, never invented. Used at the end of every legal
 * page and on Contact us.
 */
export function CompanyDetails({ locale, titled = true }: { locale: Locale; titled?: boolean }) {
  const rows = [
    { label: t(locale, "legal.company.name"), value: COMPANY.legalName },
    { label: t(locale, "legal.company.cin"), value: COMPANY.cin },
    { label: t(locale, "legal.company.address"), value: COMPANY.address },
    {
      label: t(locale, "legal.company.email"),
      value: COMPANY.email,
      href: `mailto:${COMPANY.email}`,
    },
  ].filter((r) => r.value);
  return (
    <section
      aria-labelledby={titled ? "company-h" : undefined}
      aria-label={titled ? undefined : t(locale, "legal.company.title")}
      data-testid="company-details"
      className="flex flex-col gap-2"
    >
      {titled && (
        <h2 id="company-h" className="type-h3">
          {t(locale, "legal.company.title")}
        </h2>
      )}
      <dl className="grid grid-cols-1 gap-x-4 sm:grid-cols-[max-content_minmax(0,1fr)]">
        {rows.map((r) => (
          <div key={r.label} className="contents">
            <dt className="pt-2 font-semibold sm:flex sm:min-h-11 sm:items-center sm:pt-0">
              {r.label}
            </dt>
            <dd className="flex min-h-11 items-center break-words text-ink-muted">
              {r.href ? (
                <a href={r.href} className="inline-flex min-h-11 items-center break-all text-ink">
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
  );
}
