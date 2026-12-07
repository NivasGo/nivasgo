import { getMyPlanLimits } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { AddPropertyForm } from "@/components/owner/AddPropertyForm";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PlanLimitRefusal } from "@/components/owner/PlanLimit";
import { Alert, Card, PageHeader } from "@/components/owner/ui";
import { cityOptions } from "@/lib/city-options";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.addProperty.title"), robots: { index: false, follow: false } };
}

/**
 * Add property (Srini, 2026-12-07): owners only (properties.create). When the plan has no room for another
 * property, the plan-limit prompt replaces the form (docs/adr/0031 §11), so nobody fills in a form that fails.
 */
export default async function AddPropertyPage() {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/properties/new");
  if (!ctx.isOwner) redirect(ctx.canManage ? "/owner" : "/owner/beds");
  const operatorId = ctx.property?.operator_id;
  if (!operatorId) redirect("/list-your-pg");
  const client = await sessionClient(WEB_SESSION);
  const [{ data: plan }, cities] = await Promise.all([
    getMyPlanLimits({ client, headers: { "x-operator-id": operatorId } }),
    cityOptions(locale, await getCity()),
  ]);
  const props = plan?.limits.find((l) => l.limit === "properties");
  // The same rule as the API (app/plan_limits.py check_addition): refused beyond the limit unless the owner's
  // 30 days' notice is still running.
  const refused =
    props != null &&
    props.allowed != null &&
    props.have + 1 > props.allowed &&
    !(props.over && !props.blocked)
      ? { limit: props.allowed, current: props.have }
      : null;

  return (
    <OwnerShell ctx={ctx} locale={locale}>
      <PageHeader title={t(locale, "oc.addProperty.title")} sub={t(locale, "oc.addProperty.intro")} />
      {refused ? (
        <Card title={t(locale, "oc.addProperty.limitTitle")}>
          <PlanLimitRefusal
            locale={locale}
            code="plan_limit_properties"
            counts={refused}
            isOwner
          />
        </Card>
      ) : cities.length === 0 ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <Card>
          <AddPropertyForm locale={locale} cities={cities} operatorId={operatorId} />
        </Card>
      )}
    </OwnerShell>
  );
}
