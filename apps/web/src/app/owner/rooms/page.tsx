import { propertyBedMap } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { RoomsBuilder } from "@/components/owner/RoomsBuilder";
import { Alert, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.rooms"), robots: { index: false, follow: false } };
}

export default async function RoomsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/rooms");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const { data } = p
    ? await propertyBedMap({
        client: await sessionClient(WEB_SESSION),
        path: { property_id: p.id },
      })
    : { data: undefined };

  return (
    <OwnerShell ctx={ctx} locale={locale} active="rooms">
      <PageHeader title={t(locale, "oc.nav.rooms")} sub={p?.name} />
      {!p || !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <RoomsBuilder locale={locale} propertyId={p.id} rooms={data.rooms} isOwner={ctx.isOwner} />
      )}
    </OwnerShell>
  );
}
