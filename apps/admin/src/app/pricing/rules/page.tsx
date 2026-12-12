import { listBillingPlans, listCities, listPricingRules } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import Link from "next/link";
import { AdminShell } from "@/components/AdminShell";
import { PricingTabs, effectText, ruleLines, statusTone } from "@/components/pricing";
import { Card, EmptyState, Pager, StatusPill, Tabs, btn, when, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

const STATUSES = ["draft", "active", "ended"] as const;
type Status = (typeof STATUSES)[number];

/** Pricing rules: drafts, active and ended, newest first (docs/adr/0031). */
export default async function PricingRulesPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; cursor?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/pricing");
  const sp = await searchParams;
  const status = STATUSES.includes(sp.status as Status) ? (sp.status as Status) : undefined;
  const canChange = hasRole(user, "platform_admin");
  const [{ data }, { data: plans }, { data: cities }] = await Promise.all([
    listPricingRules({ client, query: { status, cursor: sp.cursor, limit: 25 } }),
    listBillingPlans({ client }),
    listCities({ client }),
  ]);
  const names = {
    plans: Object.fromEntries(
      (plans ?? []).map((p) => [p.key, locale === "te" ? p.name_te : p.name_en]),
    ),
    cities: Object.fromEntries(
      (cities ?? []).map((c) => [c.slug, locale === "te" ? c.name_te : c.name]),
    ),
  };

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/pricing"
      title={t(locale, "admin.nav.pricing")}
      error={errorCode(sp.error)}
    >
      <PricingTabs locale={locale} current="rules" />
      <p className="text-small text-ink-muted">{t(locale, "admin.pr.rulesHelp")}</p>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <Tabs
          locale={locale}
          label={t(locale, "admin.pr.rules")}
          current={status ?? "all"}
          tabs={[
            { key: "all", href: "/pricing/rules", text: "admin.pr.all" },
            ...STATUSES.map((s) => ({
              key: s,
              href: `/pricing/rules?status=${s}`,
              text: `admin.pr.status.${s}` as const,
            })),
          ]}
        />
        {canChange && (
          <Link
            href="/pricing/rules/new"
            className={`${btn.primary} flex items-center no-underline`}
          >
            {t(locale, "admin.pr.newRule")}
          </Link>
        )}
      </div>
      {data?.items.length === 0 && <EmptyState text={t(locale, "admin.nothingHere")} />}
      <ul className="flex flex-col gap-3">
        {(data?.items ?? []).map((r) => (
          <li key={r.id}>
            <Card>
              <p className="flex flex-wrap items-center gap-2">
                <Link href={`/pricing/rules/${r.id}`} className="font-semibold">
                  {r.name}
                </Link>
                <StatusPill tone={statusTone(r.status)}>
                  {t(locale, `admin.pr.status.${r.status}`)}
                </StatusPill>
                <span className="font-semibold tabular-nums">{effectText(locale, r)}</span>
              </p>
              {ruleLines(locale, r, names).map((line) => (
                <p key={line} className="text-small">
                  {line}
                </p>
              ))}
              <p className="text-small text-ink-muted">
                {r.status === "active" && r.activated_at
                  ? t(locale, "admin.pr.activatedBy", {
                      name: r.activated_by_name ?? t(locale, "admin.pr.setup"),
                      when: when(locale, r.activated_at),
                    })
                  : r.status === "ended" && r.ended_at
                    ? t(locale, "admin.pr.endedBy", {
                        name: r.ended_by_name ?? t(locale, "admin.pr.setup"),
                        when: when(locale, r.ended_at),
                      })
                    : t(locale, "admin.pr.madeBy", {
                        name: r.created_by_name ?? t(locale, "admin.pr.setup"),
                        when: when(locale, r.created_at),
                      })}
              </p>
            </Card>
          </li>
        ))}
      </ul>
      <Pager
        locale={locale}
        href={
          data?.next_cursor
            ? withQuery("/pricing/rules", { status, cursor: data.next_cursor })
            : null
        }
      />
    </AdminShell>
  );
}
