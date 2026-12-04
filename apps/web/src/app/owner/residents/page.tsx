import { listResidents, residentDetail } from "@nivasgo/api-client";
import { formatDayMonth, formatPaise, t, type MessageKey } from "@nivasgo/i18n";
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
            <div className="overflow-x-auto rounded-card border border-line bg-surface">
              <table className="data-table min-w-[45rem]">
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
                          ["oc.col.rent", "pendingRent", "oc.col.deposit"].includes(k) ? "num" : ""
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
                        {formatPaise(r.pending_rent_paise)}
                      </td>
                      <td className="num">{formatPaise(r.deposit_held_paise)}</td>
                      <td>{formatDayMonth(r.move_in_date)}</td>
                      <td>
                        <StatusPill
                          tone={
                            r.police_verification === "rejected"
                              ? "issue"
                              : r.police_verification === "submitted"
                                ? "pending"
                                : "neutral"
                          }
                        >
                          {t(locale, `police.${r.police_verification}` as MessageKey)}
                        </StatusPill>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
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
