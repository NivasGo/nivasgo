import { listRoleGrants } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { TeamManager } from "@/components/owner/TeamManager";
import { Alert, PageHeader } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.team"), robots: { index: false, follow: false } };
}

export default async function TeamPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/team");
  if (!ctx.isOwner) redirect("/owner");
  const operatorId = ctx.property?.operator_id;
  const { data } = operatorId
    ? await listRoleGrants({
        client: await sessionClient(WEB_SESSION),
        headers: { "x-operator-id": operatorId },
      })
    : { data: undefined };

  return (
    <OwnerShell ctx={ctx} locale={locale} active="team">
      <PageHeader title={t(locale, "oc.nav.team")} />
      {!operatorId || !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <TeamManager locale={locale} operatorId={operatorId} grants={data} myUserId={ctx.user.id} />
      )}
    </OwnerShell>
  );
}
