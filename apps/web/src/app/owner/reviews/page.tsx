import { propertyReviews } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OwnerReviews } from "@/components/owner/OwnerReviews";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.reviews"), robots: { index: false, follow: false } };
}

export default async function OwnerReviewsPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/reviews");
  if (!ctx.canManage) redirect("/owner/beds");
  const p = ctx.property;
  const { data } = p
    ? await propertyReviews({
        client: await sessionClient(WEB_SESSION),
        path: { property_id: p.id },
        query: { limit: 50 },
      })
    : { data: undefined };

  return (
    <OwnerShell ctx={ctx} locale={locale} active="reviews">
      <PageHeader title={t(locale, "oc.nav.reviews")} sub={p?.name} />
      <p className="text-ink-muted">{t(locale, "oc.rev.help")}</p>
      {!data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <OwnerReviews locale={locale} reviews={data.items} isOwner={ctx.isOwner} />
      )}
    </OwnerShell>
  );
}
