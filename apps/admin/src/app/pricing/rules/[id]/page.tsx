import { getPricingRule, listBillingPlans, previewPricingRule } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import Link from "next/link";
import { notFound } from "next/navigation";
import { activateRuleAction, endRuleAction } from "@/app/pricing/actions";
import { AdminShell } from "@/components/AdminShell";
import { PricingTabs, cycleText, effectText, money, statusTone } from "@/components/pricing";
import { RuleForm } from "@/components/RuleForm";
import { Card, Stat, StatusPill, btn, when } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

/** One pricing rule: the form (drafts only), What changes, and Activate / End (docs/adr/0031). */
export default async function RulePage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/pricing");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const [{ data: rule }, { data: preview }, { data: plans }] = await Promise.all([
    getPricingRule({ client, path: { rule_id: id } }),
    previewPricingRule({ client, path: { rule_id: id } }),
    listBillingPlans({ client }),
  ]);
  if (!rule) notFound();
  const canChange = hasRole(user, "platform_admin");
  const planName = Object.fromEntries(
    (plans ?? []).map((p) => [p.key, locale === "te" ? p.name_te : p.name_en]),
  );
  const change = preview?.monthly_change_paise ?? 0;

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/pricing"
      title={rule.name}
      error={errorCode((await searchParams).error)}
    >
      <PricingTabs locale={locale} current="rules" />
      <Link href="/pricing/rules" className="flex min-h-11 items-center self-start">
        ← {t(locale, "admin.pr.back")}
      </Link>
      <p className="flex flex-wrap items-center gap-2">
        <StatusPill tone={statusTone(rule.status)}>
          {t(locale, `admin.pr.status.${rule.status}`)}
        </StatusPill>
        <b className="tabular-nums">{effectText(locale, rule)}</b>
      </p>
      <p className="text-small text-ink-muted">
        {[
          t(locale, "admin.pr.madeBy", {
            name: rule.created_by_name ?? t(locale, "admin.pr.setup"),
            when: when(locale, rule.created_at),
          }),
          rule.activated_at &&
            t(locale, "admin.pr.activatedBy", {
              name: rule.activated_by_name ?? t(locale, "admin.pr.setup"),
              when: when(locale, rule.activated_at),
            }),
          rule.ended_at &&
            t(locale, "admin.pr.endedBy", {
              name: rule.ended_by_name ?? t(locale, "admin.pr.setup"),
              when: when(locale, rule.ended_at),
            }),
        ]
          .filter(Boolean)
          .join(" · ")}
      </p>

      {preview && (
        <Card>
          <h2 className="type-h3">{t(locale, "admin.pr.whatChanges")}</h2>
          <p className="text-small text-ink-muted">{t(locale, "admin.pr.previewHelp")}</p>
          <div className="grid grid-cols-2 gap-3 lg:grid-cols-5">
            <Stat label={t(locale, "admin.pr.matching")} value={preview.owners_matching} />
            <Stat label={t(locale, "admin.pr.affected")} value={preview.owners_affected} />
            <Stat
              label={t(locale, "admin.pr.revBefore")}
              value={money(preview.monthly_before_paise)}
            />
            <Stat
              label={t(locale, "admin.pr.revAfter")}
              value={money(preview.monthly_after_paise)}
            />
            <Stat
              label={t(locale, "admin.pr.revChange")}
              value={`${change > 0 ? "+" : change < 0 ? "−" : ""}${money(Math.abs(change))}`}
            />
          </div>
          {preview.sample.length === 0 ? (
            <p>{t(locale, "admin.pr.nobodyChanges")}</p>
          ) : (
            <ul className="flex flex-col gap-1">
              {preview.sample.map((o) => (
                <li key={o.operator_id} className="flex flex-wrap gap-x-2">
                  <b>{o.name}</b>
                  <span className="tabular-nums">
                    {t(locale, "admin.pr.move", {
                      plan: planName[o.plan_key] ?? o.plan_key,
                      cycle: cycleText(locale, o.cycle),
                      before: money(o.before_paise),
                      after: money(o.after_paise),
                    })}
                  </span>
                </li>
              ))}
            </ul>
          )}
          <Link
            href={`/pricing/check?draft=${rule.id}`}
            className="flex min-h-11 items-center self-start"
          >
            {t(locale, "admin.pr.checkWith")} →
          </Link>
        </Card>
      )}

      {canChange && rule.status === "draft" && (
        <Card>
          <p className="text-small text-ink-muted">{t(locale, "admin.pr.activateHelp")}</p>
          <form action={activateRuleAction.bind(null, rule.id)}>
            <button type="submit" className={btn.primary}>
              {t(locale, "admin.pr.activate")}
            </button>
          </form>
        </Card>
      )}
      {canChange && rule.status === "active" && (
        <Card>
          <p className="text-small text-ink-muted">{t(locale, "admin.pr.endHelp")}</p>
          <form action={endRuleAction.bind(null, rule.id)}>
            <button type="submit" className={btn.danger}>
              {t(locale, "admin.pr.end")}
            </button>
          </form>
        </Card>
      )}
      {rule.status !== "draft" && (
        <p className="text-small text-ink-muted">
          {t(locale, "admin.pr.locked", {
            status: t(locale, `admin.pr.status.${rule.status}`).toLowerCase(),
          })}
        </p>
      )}
      <RuleForm
        locale={locale}
        client={client}
        rule={rule}
        editable={canChange && rule.status === "draft"}
      />
    </AdminShell>
  );
}
