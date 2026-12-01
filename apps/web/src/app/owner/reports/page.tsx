import { reports } from "@nivasgo/api-client";
import { formatMonth, formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.reports"), robots: { index: false } };
}

/** Monthly occupancy and rent, the request funnel and rent-roll exports. Owner only. */
export default async function ReportsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/reports");
  if (!ctx.isOwner) redirect("/owner");
  const p = ctx.property;
  const { data } = p
    ? await reports({
        client: await sessionClient(WEB_SESSION),
        path: { property_id: p.id },
        query: { months: 6 },
      })
    : { data: undefined };
  const funnel: [MessageKey, number][] = data
    ? [
        ["oc.rep.visitsRequested", data.funnel_30_days.visits_requested],
        ["oc.rep.visitsConfirmed", data.funnel_30_days.visits_confirmed],
        ["oc.rep.bookingsRequested", data.funnel_30_days.bookings_requested],
        ["oc.rep.bookingsAccepted", data.funnel_30_days.bookings_accepted],
        ["oc.rep.bookingsConfirmed", data.funnel_30_days.bookings_confirmed],
        ["oc.rep.movedIn", data.funnel_30_days.moved_in],
      ]
    : [];
  const top = Math.max(1, ...funnel.map(([, n]) => n));
  const exportLink = (kind: string) => `/owner/exports/${kind}?property=${p?.id ?? ""}`;
  const th = "p-2 text-left font-semibold";
  const td = "p-2 tabular-nums";

  return (
    <OwnerShell ctx={ctx} locale={locale} active="reports">
      <PageHeader title={t(locale, "oc.nav.reports")} sub={p?.name} />
      {!p || !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <div className="flex flex-col gap-4">
          <Card title={t(locale, "oc.rep.monthly")}>
            <div className="overflow-x-auto">
              <table className="w-full min-w-[560px] border-collapse">
                <caption className="sr-only">{t(locale, "oc.rep.monthly")}</caption>
                <thead className="border-b border-line">
                  <tr>
                    <th scope="col" className={th}>
                      {t(locale, "oc.rep.month")}
                    </th>
                    <th scope="col" className={th}>
                      {t(locale, "oc.rep.occupancy")}
                    </th>
                    <th scope="col" className={th}>
                      {t(locale, "oc.rep.billed")}
                    </th>
                    <th scope="col" className={th}>
                      {t(locale, "oc.rep.collected")}
                    </th>
                    <th scope="col" className={th}>
                      {t(locale, "oc.rep.moveIns")}
                    </th>
                    <th scope="col" className={th}>
                      {t(locale, "oc.rep.moveOuts")}
                    </th>
                  </tr>
                </thead>
                <tbody className="divide-y divide-line">
                  {[...data.months].reverse().map((m) => (
                    <tr key={m.month}>
                      <th scope="row" className="p-2 text-left font-normal">
                        {formatMonth(m.month)}
                      </th>
                      <td className={td}>
                        <span className="flex items-center gap-2">
                          <span className="h-2 w-16 rounded-chip bg-line" aria-hidden>
                            <span
                              className="block h-2 rounded-chip bg-teal-700"
                              style={{ width: `${Math.min(100, m.occupancy_percent)}%` }}
                            />
                          </span>
                          {m.occupancy_percent}%
                        </span>
                      </td>
                      <td className={td}>{formatPaise(m.rent_billed_paise)}</td>
                      <td className={td}>{formatPaise(m.rent_collected_paise)}</td>
                      <td className={td}>{m.move_ins}</td>
                      <td className={td}>{m.move_outs}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          </Card>
          <div className="grid grid-cols-1 gap-4 lg:grid-cols-2">
            <Card title={t(locale, "oc.rep.funnel")}>
              <ul className="flex flex-col gap-2">
                {funnel.map(([k, n]) => (
                  <li key={k} className="flex flex-col gap-1">
                    <span className="flex justify-between">
                      <span>{t(locale, k)}</span>
                      <b className="tabular-nums">{n}</b>
                    </span>
                    <span className="h-2 rounded-chip bg-line" aria-hidden>
                      <span
                        className="block h-2 rounded-chip bg-marigold"
                        style={{ width: `${(100 * n) / top}%` }}
                      />
                    </span>
                  </li>
                ))}
              </ul>
            </Card>
            <Card title={t(locale, "oc.export.title")}>
              <p className="text-caption text-ink-600">{t(locale, "oc.export.note")}</p>
              <a
                href={exportLink("rent-roll.pdf")}
                className="flex min-h-11 items-center text-teal-700 underline"
              >
                {t(locale, "oc.export.rentRoll")}
              </a>
              <a
                href={exportLink("rent-roll.csv")}
                className="flex min-h-11 items-center text-teal-700 underline"
              >
                {t(locale, "oc.export.rentRollCsv")}
              </a>
            </Card>
          </div>
        </div>
      )}
    </OwnerShell>
  );
}
