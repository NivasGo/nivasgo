import { propertyPhotos } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { CheckCrops } from "@/components/owner/CheckCrops";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "pe.check.title"), robots: { index: false, follow: false } };
}

export default async function CheckCropsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/listing/check-crops");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const photos = p ? await propertyPhotos({ client, path: { property_id: p.id } }) : null;

  return (
    <OwnerShell ctx={ctx} locale={locale} active="listing">
      <PageHeader title={t(locale, "pe.check.title")} />
      {!p || !photos?.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <CheckCrops photos={photos.data} propertyId={p.id} locale={locale} />
      )}
    </OwnerShell>
  );
}
