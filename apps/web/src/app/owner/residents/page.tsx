import { listResidents, residentDetail } from "@nivasgo/api-client";
import { formatDayMonth, formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { ResidentPanel } from "@/components/owner/ResidentPanel";
import { Alert, Card, PageHeader, btn, StatusPill, EmptyState } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.residents"), robots: { index: false, follow: false } };
}

function PolicePill({ locale, status }: { locale: Locale; status: string }) {
  return (
    <StatusPill
      tone={status === "rejected" ? "issue" : status === "submitted" ? "pending" : "neutral"}
    >
      {t(locale, `police.${status}` as MessageKey)}
    </StatusPill>
  );
}

export default async function ResidentsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; stay?: string; cursor?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/residents");
  if (!ctx.canManage) redirect("/owner/beds");
  const { state: s, stay, cursor } = await searchParams;
  const state = s === "past" ? "past" : "current";
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const [{ data }, detail] = p
    ? await Promise.all([
        listResidents({ client, path: { property_id: p.id }, query: { state, cursor, limit: 50 } }),
        stay && /^[0-9a-f-]{36}$/i.test(stay)
          ? residentDetail({ client, path: { stay_id: stay } })
          : Promise.resolve({ data: undefined }),
      ])
    : [{ data: undefined }, { data: undefined }];
  const exportHref = (kind: string, language = "en") =>
    `/owner/exports/${kind}?property=${p?.id}&language=${language}`;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="residents">
      <PageHeader
        title={t(locale, "oc.nav.residents")}
        sub={p?.name}
        actions={
          <Link href="/owner/move-in" className={btn.primary}>
            {t(locale, "oc.action.moveIn")}
          </Link>
        }
      />
      <nav aria-label={t(locale, "oc.nav.residents")} className="flex gap-2">
        {(["current", "past"] as const).map((x) => (
          <Link
            key={x}
            href={`/owner/residents?state=${x}`}
            aria-current={state === x ? "page" : undefined}
            className={`flex h-11 items-center rounded-chip border px-4 no-underline ${
              state === x
                ? "border-ink bg-surface-subtle font-semibold text-ink-hover"
                : "border-line-input bg-surface text-ink"
            }`}
          >
            {t(locale, x === "current" ? "oc.res.current" : "oc.res.past")}
          </Link>
        ))}
      </nav>
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
        <div className="min-w-0 flex-1">
          {!data ? (
            <Alert tone="error">{t(locale, "search.error")}</Alert>
          ) : data.items.length === 0 ? (
            <EmptyState
              text={t(locale, "oc.res.empty")}
              action={
                <Link href="/owner/move-in" className={btn.primary}>
                  {t(locale, "moveIn")}
                </Link>
              }
            />
          ) : (
            <>
              {/* Phones: one card per resident, so Pending rent is never cut off (table from md up). */}
              <ul className="flex flex-col gap-2 md:hidden">
                {data.items.map((r) => (
                  <li
                    key={r.stay_id}
                    className={`flex flex-col gap-2 rounded-card border border-line p-3 ${
                      r.stay_id === stay ? "bg-surface-subtle" : "bg-surface"
                    }`}
                  >
                    <div className="flex items-start justify-between gap-2">
                      <Link
                        href={`/owner/residents?state=${state}&stay=${r.stay_id}`}
                        className="flex min-h-11 min-w-0 items-center break-words font-semibold"
                      >
                        {r.full_name}
                      </Link>
                      <span className="shrink-0 pt-2.5 text-small text-ink-muted">
                        {t(locale, "oc.room", { label: `${r.room_label} ${r.bed_label}` })}
                      </span>
                    </div>
                    <dl className="grid grid-cols-3 gap-2 text-small">
                      <div className="flex flex-col">
                        <dt className="text-ink-muted">{t(locale, "oc.col.rent")}</dt>
                        <dd className="tabular-nums">{formatPaise(r.rent_paise)}</dd>
                      </div>
                      <div className="flex flex-col">
                        <dt className="text-ink-muted">{t(locale, "pendingRent")}</dt>
                        <dd
                          className={`tabular-nums ${r.pending_rent_paise > 0 ? "font-semibold text-danger" : ""}`}
                        >
                          {formatPaise(Math.max(0, r.pending_rent_paise))}
                        </dd>
                      </div>
                      <div className="flex flex-col">
                        <dt className="text-ink-muted">{t(locale, "oc.col.deposit")}</dt>
                        <dd className="tabular-nums">{formatPaise(r.deposit_held_paise)}</dd>
                      </div>
                    </dl>
                    <div className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
                      <span>
                        {t(locale, "moveIn")} {formatDayMonth(r.move_in_date)}
                        {r.move_out_date
                          ? ` · ${t(locale, "oc.set.movedOut", { date: formatDayMonth(r.move_out_date) })}`
                          : ""}
                      </span>
                      <PolicePill locale={locale} status={r.police_verification} />
                    </div>
                  </li>
                ))}
              </ul>
              <div className="hidden overflow-x-auto rounded-card border border-line bg-surface md:block">
                <table className="data-table min-w-[38rem]">
                  <thead>
                    <tr className="bg-surface-subtle text-left text-small text-ink-muted">
                      {(
                        [
                          "oc.col.roomBed",
                          "oc.col.name",
                          "oc.col.rent",
                          "pendingRent",
                          "oc.col.deposit",
                          "moveIn",
                          "oc.col.police",
                        ] as MessageKey[]
                      ).map((k) => (
                        <th
                          key={k}
                          scope="col"
                          className={
                            ["oc.col.rent", "pendingRent", "oc.col.deposit"].includes(k)
                              ? "num"
                              : ""
                          }
                        >
                          {t(locale, k)}
                        </th>
                      ))}
                    </tr>
                  </thead>
                  <tbody>
                    {data.items.map((r) => (
                      <tr key={r.stay_id} className={r.stay_id === stay ? "bg-surface-subtle" : ""}>
                        <td>
                          {r.room_label} {r.bed_label}
                        </td>
                        <td>
                          <Link href={`/owner/residents?state=${state}&stay=${r.stay_id}`}>
                            {r.full_name}
                          </Link>
                        </td>
                        <td className="num">{formatPaise(r.rent_paise)}</td>
                        <td
                          className={`num ${r.pending_rent_paise > 0 ? "font-semibold text-danger" : ""}`}
                        >
                          {formatPaise(Math.max(0, r.pending_rent_paise))}
                        </td>
                        <td className="num">{formatPaise(r.deposit_held_paise)}</td>
                        <td>{formatDayMonth(r.move_in_date)}</td>
                        <td>
                          <PolicePill locale={locale} status={r.police_verification} />
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </>
          )}
          {data?.next_cursor && (
            <Link
              href={`/owner/residents?state=${state}&cursor=${encodeURIComponent(data.next_cursor)}`}
              className={`${btn.secondary} mt-3`}
            >
              {t(locale, "search.next")} ›
            </Link>
          )}
          {p && (
            <Card title={t(locale, "oc.export.title")}>
              <p className="text-small text-ink-muted">{t(locale, "oc.export.note")}</p>
              <div className="flex flex-wrap gap-2">
                <a className={btn.secondary} href={exportHref("resident-register.pdf")}>
                  {t(locale, "oc.export.register")}
                </a>
                <a className={btn.secondary} href={exportHref("resident-register.pdf", "te")}>
                  {t(locale, "oc.export.registerTe")}
                </a>
                <a className={btn.secondary} href={exportHref("resident-register.csv")}>
                  {t(locale, "oc.export.registerCsv")}
                </a>
                {ctx.isOwner && (
                  <>
                    <a className={btn.secondary} href={exportHref("rent-roll.pdf", locale)}>
                      {t(locale, "oc.export.rentRoll")}
                    </a>
                    <a className={btn.secondary} href={exportHref("rent-roll.csv")}>
                      {t(locale, "oc.export.rentRollCsv")}
                    </a>
                  </>
                )}
              </div>
            </Card>
          )}
        </div>
        {detail.data && (
          <div className="xl:w-[26.25rem]">
            <ResidentPanel d={detail.data} locale={locale} />
          </div>
        )}
      </div>
    </OwnerShell>
  );
}
