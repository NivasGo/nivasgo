import { propertyMeterReadings } from "@nivasgo/api-client";
import { formatMonthName, formatPaise, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { MeterList } from "@/components/owner/MeterList";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, PageHeader, btn } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "meter.list.title"), robots: { index: false, follow: false } };
}

/** One page to enter this month's electricity readings for every current resident of the property. */
export default async function MeterReadingsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/meter-readings");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const month = new Intl.DateTimeFormat("en-CA", {
    timeZone: "Asia/Kolkata",
    year: "numeric",
    month: "2-digit",
  })
    .format(new Date())
    .slice(0, 7);
  const res = p
    ? await propertyMeterReadings({ client, path: { property_id: p.id }, query: { month } })
    : null;
  const data = res?.data;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="residents">
      <PageHeader
        title={t(locale, "meter.list.title")}
        sub={
          data?.metered && data.unit_paise
            ? `${p?.name ?? ""} · ${t(locale, "meter.list.sub", {
                month: formatMonthName(locale, data.month),
                rate: formatPaise(data.unit_paise),
              })}`
            : p?.name
        }
      />
      {!p ? null : !data ? (
        <Alert tone="error">
          {t(
            locale,
            res?.response?.status === 403 ? "meter.list.noAccess" : "meter.list.loadError",
          )}
        </Alert>
      ) : !data.metered ? (
        <div className="flex flex-col items-start gap-3 rounded-panel bg-surface-subtle p-4 sm:p-6">
          <p data-testid="meter-not-metered">{t(locale, "meter.list.notMetered")}</p>
          <Link href="/owner/listing" className={btn.secondary}>
            {t(locale, "meter.list.openListing")}
          </Link>
        </div>
      ) : (
        <MeterList
          locale={locale}
          propertyId={p.id}
          month={data.month.slice(0, 7)}
          unitPaise={data.unit_paise ?? 0}
          rows={data.rows}
        />
      )}
    </OwnerShell>
  );
}
