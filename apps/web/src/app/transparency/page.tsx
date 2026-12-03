import { transparencyReports, type TransparencyReport } from "@nivasgo/api-client";
import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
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

/**
 * Monthly transparency report (docs/adr/0023): how often police and officials asked for resident data,
 * what was approved and what was shown. Counts only; published on the 1st for the month before.
 */
export default async function TransparencyPage() {
  const locale = await getLocale();
  const city = await getCity();
  const { data: reports } = await transparencyReports({ client: publicClient(3600) });

  return (
    <PublicShell locale={locale} city={city}>
      <div className="mx-auto flex max-w-[53.75rem] flex-col gap-4 px-4 py-8 sm:px-6">
        <h1 className="type-h1">{t(locale, "tp.title")}</h1>
        <p className="text-ink-muted">{t(locale, "tp.intro")}</p>
        <ul className="flex flex-col gap-1 text-ink-muted">
          {(["tp.rule1", "tp.rule2", "tp.rule3", "tp.rule4"] as const).map((k) => (
            <li key={k}>· {t(locale, k)}</li>
          ))}
        </ul>
        {!reports && <p role="alert">{t(locale, "search.error")}</p>}
        {reports && reports.length === 0 && (
          <p className="text-ink-muted">{t(locale, "tp.none")}</p>
        )}
        {(reports ?? []).map((r) => (
          <Month key={r.month} r={r} locale={locale} />
        ))}
      </div>
    </PublicShell>
  );
}

function Month({ r, locale }: { r: TransparencyReport; locale: Locale }) {
  const d = r.data;
  const month = new Intl.DateTimeFormat(locale === "te" ? "te-IN" : "en-IN", {
    month: "long",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(r.month));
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
  return (
    <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
      <h2 className="type-h3">{month}</h2>
      <dl className="grid grid-cols-[1fr_auto] gap-x-6 gap-y-1">
        {rows.map(([k, v]) => (
          <div key={k} className="contents">
            <dt className="text-ink-muted">{t(locale, k)}</dt>
            <dd className="text-right tabular-nums">{v}</dd>
          </div>
        ))}
      </dl>
      <p className="text-small text-ink-muted">
        {t(locale, "tp.byPurpose")} {breakdown("authp.purpose", d.by_purpose)}
      </p>
      <p className="text-small text-ink-muted">
        {t(locale, "tp.byScope")} {breakdown("authp.scope", d.by_scope)}
      </p>
      <p className="text-small text-ink-muted">
        {t(locale, "tp.byKind")} {breakdown("authp.kind", d.by_authority_kind)}
      </p>
    </section>
  );
}
