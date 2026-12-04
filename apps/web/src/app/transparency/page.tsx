import { transparencyReports, type TransparencyReport } from "@nivasgo/api-client";
import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { PublicShell } from "@/components/PublicShell";
import { publicClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "tp.title"),
    description: t(locale, "tp.intro"),
    alternates: { canonical: "/transparency" },
  };
}

const monthName = (locale: Locale, iso: string) =>
  new Intl.DateTimeFormat(locale === "te" ? "te-IN" : "en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));

/**
 * Monthly transparency report (docs/adr/0023, section 3h): pick a month, see four headline numbers and the
 * full table, and the rules. A month with no requests says so in one line; its table stays available behind
 * "Show all figures". Counts only; published on the 1st for the month before.
 */
export default async function TransparencyPage({
  searchParams,
}: {
  searchParams: Promise<{ month?: string }>;
}) {
  const locale = await getLocale();
  const city = await getCity();
  const { data: reports } = await transparencyReports({ client: publicClient(3600) });
  const wanted = (await searchParams).month;
  const list = reports ?? [];
  const current = list.find((r) => r.month.slice(0, 7) === wanted) ?? list[0];

  return (
    <PublicShell locale={locale} city={city} muted>
      <div className="page flex max-w-[60rem] flex-col gap-8 py-10 md:py-14">
        <header className="flex flex-col gap-3">
          <h1 className="type-h1">{t(locale, "tp.title")}</h1>
          <p className="text-lead text-ink-muted">{t(locale, "tp.intro")}</p>
        </header>

        {!reports && <p role="alert">{t(locale, "search.error")}</p>}
        {reports && list.length === 0 && <p className="text-ink-muted">{t(locale, "tp.none")}</p>}

        {current && (
          <>
            <nav aria-label={t(locale, "tp.month")} className="flex flex-col gap-2">
              <span className="text-label text-ink-muted">{t(locale, "tp.month")}</span>
              <ul className="flex gap-2 overflow-x-auto pb-1 [scrollbar-width:none]">
                {list.map((r) => {
                  const on = r.month === current.month;
                  return (
                    <li key={r.month}>
                      <Link
                        href={`/transparency?month=${r.month.slice(0, 7)}`}
                        aria-current={on ? "page" : undefined}
                        className={`flex h-11 items-center whitespace-nowrap rounded-chip border px-4 font-semibold no-underline ${
                          on
                            ? "border-ink bg-ink text-surface hover:text-surface"
                            : "border-line-input bg-surface text-ink hover:bg-surface-subtle"
                        }`}
                      >
                        {monthName(locale, r.month)}
                      </Link>
                    </li>
                  );
                })}
              </ul>
            </nav>
            <Month r={current} locale={locale} />
          </>
        )}

        <section
          aria-labelledby="rules-h"
          className="flex flex-col gap-3 rounded-card bg-surface p-5"
        >
          <h2 id="rules-h" className="type-h3">
            {t(locale, "tp.rulesTitle")}
          </h2>
          <ul className="flex list-disc flex-col gap-1.5 pl-5 text-ink-muted">
            {(["tp.rule1", "tp.rule2", "tp.rule3", "tp.rule4"] as const).map((k) => (
              <li key={k}>{t(locale, k)}</li>
            ))}
          </ul>
        </section>
      </div>
    </PublicShell>
  );
}

function Month({ r, locale }: { r: TransparencyReport; locale: Locale }) {
  const d = r.data;
  const month = monthName(locale, r.month);
  const kpis: [MessageKey, number | string][] = [
    ["tp.kpi.received", d.requests_received],
    ["tp.kpi.approved", d.approved],
    ["tp.kpi.people", d.people_disclosed],
    ["tp.kpi.median", d.median_hours_to_approval == null ? "—" : d.median_hours_to_approval],
  ];
  const rows: [MessageKey, number | string][] = [
    ["tp.received", d.requests_received],
    ["tp.approved", d.approved],
    ["tp.rejected", d.rejected],
    ["tp.revoked", d.revoked],
    ["tp.expired", d.expired_undecided],
    ["tp.confidential", d.confidential],
    ["tp.people", d.people_disclosed],
    ["tp.hostels", d.hostels_concerned],
    ["tp.exportsResidents", d.exports.residents ?? 0],
    ["tp.exportsCompliance", d.exports.compliance ?? 0],
    ["tp.authorities", d.authorities],
    ["tp.median", d.median_hours_to_approval == null ? "—" : `${d.median_hours_to_approval}`],
  ];
  const breakdown = (prefix: string, values: Record<string, number>) =>
    Object.entries(values)
      .map(([k, n]) => `${t(locale, `${prefix}.${k}` as MessageKey)}: ${n}`)
      .join(" · ");
  const table = (
    <div className="flex flex-col gap-3">
      <div className="overflow-x-auto rounded-card border border-line bg-surface">
        <table className="data-table">
          <caption className="sr-only">{t(locale, "tp.allFigures", { month })}</caption>
          <tbody>
            {rows.map(([k, v]) => (
              <tr key={k}>
                <th scope="row" className="font-normal text-ink-muted">
                  {t(locale, k)}
                </th>
                <td className="num">{v}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      {[
        ["tp.byPurpose", "authp.purpose", d.by_purpose],
        ["tp.byScope", "authp.scope", d.by_scope],
        ["tp.byKind", "authp.kind", d.by_authority_kind],
      ].map(([label, prefix, values]) =>
        Object.keys(values as object).length ? (
          <p key={label as string} className="text-small text-ink-muted">
            {t(locale, label as MessageKey)}{" "}
            {breakdown(prefix as string, values as Record<string, number>)}
          </p>
        ) : null,
      )}
    </div>
  );

  if (d.requests_received === 0) {
    return (
      <section aria-labelledby="month-h" className="flex flex-col gap-4">
        <h2 id="month-h" className="type-h2">
          {month}
        </h2>
        <p className="rounded-card border border-line bg-surface p-5 text-lead">
          {t(locale, "tp.noneMonth", { month })}
        </p>
        <details className="group">
          <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
            {t(locale, "tp.showAll")}
          </summary>
          <div className="pt-3">{table}</div>
        </details>
      </section>
    );
  }
  return (
    <section aria-labelledby="month-h" className="flex flex-col gap-4">
      <h2 id="month-h" className="type-h2">
        {month}
      </h2>
      <ul className="grid grid-cols-2 gap-3 md:grid-cols-4">
        {kpis.map(([k, v]) => (
          <li
            key={k}
            className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4"
          >
            <span className="type-h2 tabular-nums">{v}</span>
            <span className="text-small text-ink-muted">{t(locale, k)}</span>
          </li>
        ))}
      </ul>
      {table}
    </section>
  );
}
