import { propertyBedMap } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { BedMapView } from "@/components/owner/BedMapView";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.beds"), robots: { index: false, follow: false } };
}

export default async function BedsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/beds");
  const p = ctx.property;
  const { data } = p
    ? await propertyBedMap({
        client: await sessionClient(WEB_SESSION),
        path: { property_id: p.id },
      })
    : { data: undefined };
  return (
    <OwnerShell ctx={ctx} locale={locale} active="beds">
      <PageHeader title={t(locale, "oc.nav.beds")} sub={p?.name} />
      {!p ? (
        <p>{t(locale, "oc.noProperty")}</p>
      ) : !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <BedMapView map={data} locale={locale} canManage={ctx.canManage} />
      )}
    </OwnerShell>
  );
}
