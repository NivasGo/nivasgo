import {
  listResidents,
  propertyMeterReadings,
  requestsWaiting,
  residentDetail,
  stayMeterReadings,
} from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Icon } from "@/components/icons";
import { ResidentList } from "@/components/owner/ResidentList";
import { ResidentPanel } from "@/components/owner/ResidentPanel";
import { Alert, Card, EmptyState, IconTile, PageHeader, btn } from "@/components/owner/ui";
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
  // Up to 100 a page (the API's most): the search filters what is loaded, in the browser (ResidentList).
  const [{ data }, detail, waiting] = p
    ? await Promise.all([
        listResidents({
          client,
          path: { property_id: p.id },
          query: { state, cursor, limit: 100 },
        }),
        stay && /^[0-9a-f-]{36}$/i.test(stay)
          ? residentDetail({ client, path: { stay_id: stay } })
          : Promise.resolve({ data: undefined }),
        requestsWaiting({ client, query: { property_id: p.id } }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }];
  // The meter card: nothing for a 403 (a role without meter readings), an error line if the load failed.
  const stayId = stay && /^[0-9a-f-]{36}$/i.test(stay) ? stay : null;
  const meterRes =
    p && stayId && detail.data && !detail.data.resident.move_out_date
      ? await stayMeterReadings({ client, path: { stay_id: stayId } })
      : null;
  const meter = !meterRes
    ? null
    : meterRes.data
      ? meterRes.data
      : meterRes.response?.status === 403
        ? null
        : "error";
  // Whom the room meter charges ("shared with Sana, Kiran"): from the property's meter list.
  const meterNames =
    p && meter && meter !== "error" && meter.metered && meter.meter.kind === "room"
      ? ((
          await propertyMeterReadings({
            client,
            path: { property_id: p.id },
            query: { month: meter.this_month.slice(0, 7) },
          })
        ).data?.rows.find((x) => x.kind === "room" && x.room_id === meter.meter.room_id)
          ?.residents ?? [])
      : [];
  const waitingCount = waiting.data?.waiting ?? 0;
  const exportHref = (kind: string, language = "en") =>
    `/owner/exports/${kind}?property=${p?.id}&language=${language}`;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="residents">
      <PageHeader
        title={t(locale, "oc.nav.residents")}
        sub={p?.name}
        actions={
          <>
            <Link href="/owner/meter-readings" className={btn.secondary}>
              <Icon name="bolt" size={18} className="me-2 shrink-0" />
              {t(locale, "meter.list.link")}
            </Link>
            <Link href="/owner/move-in" className={btn.brand}>
              <Icon name="plus" size={18} className="shrink-0" />
              {t(locale, "oc.action.moveIn")}
            </Link>
          </>
        }
      />
      {/* Phones: Requests first inside Residents (the tab holds them), then the bed map (Srini, 2026-12-07). From
          768 the sidebar's Residents group has the same order. */}
      <ul className="flex flex-col divide-y divide-line rounded-panel bg-surface-subtle px-4 md:hidden">
        {(
          [
            ["/owner/requests", "inbox", "owner.requestsTitle", waitingCount],
            ["/owner/beds", "pg", "oc.nav.beds", 0],
          ] as const
        ).map(([href, icon, label, count]) => (
          <li key={href}>
            <Link
              href={href}
              className="flex min-h-14 items-center gap-3 py-2 font-medium text-ink no-underline hover:text-ink-hover"
            >
              <IconTile name={icon} />
              <span className="min-w-0 flex-1 break-words">{t(locale, label)}</span>
              {count > 0 && (
                <span className="rounded-chip bg-accent-text px-2 text-label font-semibold text-surface">
                  {t(locale, "oc.badge.waiting", { count })}
                </span>
              )}
              <Icon name="chevron-right" size={18} className="shrink-0 text-ink-muted" />
            </Link>
          </li>
        ))}
      </ul>
      <nav aria-label={t(locale, "oc.nav.residents")} className="flex gap-2">
        {(["current", "past"] as const).map((x) => (
          <Link
            key={x}
            href={`/owner/residents?state=${x}`}
            aria-current={state === x ? "page" : undefined}
            className={`flex h-11 items-center rounded-chip px-4 no-underline ${
              state === x
                ? "bg-ink font-semibold text-surface hover:text-surface"
                : "bg-surface-subtle text-ink hover:bg-accent-tint"
            }`}
          >
            {t(locale, x === "current" ? "oc.res.current" : "oc.res.past")}
          </Link>
        ))}
      </nav>
      <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
        <div className="flex min-w-0 flex-1 flex-col gap-4">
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
            <ResidentList locale={locale} rows={data.items} state={state} selected={stay} />
          )}
          {data?.next_cursor && (
            <Link
              href={`/owner/residents?state=${state}&cursor=${encodeURIComponent(data.next_cursor)}`}
              className={`${btn.secondary} self-start`}
            >
              {t(locale, "search.next")} ›
            </Link>
          )}
          {p && (
            <Card title={t(locale, "oc.export.title")} icon="book">
              <p className="text-small text-ink-muted">{t(locale, "oc.export.note")}</p>
              <div className="flex flex-wrap gap-2">
                <a className={btn.secondary} href={exportHref("resident-register.pdf")}>
                  {t(locale, "oc.export.register")}
                </a>
                <a className={btn.secondary} href={exportHref("resident-register.pdf", "te")}>
                  {t(locale, "oc.export.registerTe")}
                </a>
                <a className={btn.secondary} href={exportHref("resident-register.pdf", "hi")}>
                  {t(locale, "oc.export.registerHi")}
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
            <ResidentPanel
              d={detail.data}
              locale={locale}
              property={ctx.property?.name ?? ""}
              propertyId={ctx.property?.id ?? ""}
              meter={meter}
              meterNames={meterNames}
            />
          </div>
        )}
      </div>
    </OwnerShell>
  );
}
