import {
  getVisitHours,
  listLocalities,
  listTransitPoints,
  propertyPhotos,
  propertySettings,
} from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { ListingEditor } from "@/components/owner/ListingEditor";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, PageHeader } from "@/components/owner/ui";
import { publicClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.listing"), robots: { index: false, follow: false } };
}

export default async function ListingEditorPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/listing");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const [settings, photos, hours, transit] = p
    ? await Promise.all([
        propertySettings({ client, path: { property_id: p.id } }),
        propertyPhotos({ client, path: { property_id: p.id } }),
        getVisitHours({ client, path: { property_id: p.id } }),
        listTransitPoints({ client, path: { property_id: p.id } }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }, { data: undefined }];
  const { data: localities } = settings.data
    ? await listLocalities({ client: publicClient(3600), path: { city: settings.data.city_slug } })
    : { data: undefined };

  return (
    <OwnerShell ctx={ctx} locale={locale} active="listing">
      <PageHeader title={t(locale, "oc.le.title", { name: p?.name ?? "" })} />
      {!settings.data || !photos.data || !hours.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <ListingEditor
          locale={locale}
          s={settings.data}
          photos={photos.data}
          hours={hours.data}
          transit={transit.data ?? []}
          localities={localities ?? []}
          isOwner={ctx.isOwner}
          mapsProvider={process.env.MAPS_PROVIDER ?? ""}
          mapsKey={process.env.MAPS_BROWSER_KEY ?? ""}
        />
      )}
    </OwnerShell>
  );
}
