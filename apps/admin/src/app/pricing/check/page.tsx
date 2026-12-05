import {
  getPricingRule,
  listBillingPlans,
  listPricingOwners,
  priceCheck,
  problemCode,
} from "@nivasgo/api-client";
import { t, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { AdminShell } from "@/components/AdminShell";
import { PricingTabs, bandText, cycleText, day, money } from "@/components/pricing";
import { Card, Empty, btn, input, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

const UUID = /^[0-9a-f-]{36}$/i;

/**
 * Price check, step by step (docs/adr/0031): the owner's facts, every active rule and why it does or
 * doesn't apply, the winner, stackable rules, the price and GST. Read-only; finance can use it too.
 */
export default async function PriceCheckPage({
  searchParams,
}: {
  searchParams: Promise<{
    q?: string;
    operator?: string;
    plan?: string;
    cycle?: string;
    on?: string;
    promo?: string;
    draft?: string;
  }>;
}) {
  const { user, locale, client } = await adminPage("/pricing");
  const sp = await searchParams;
  const q = (sp.q ?? "").slice(0, 60);
  const operator = sp.operator && UUID.test(sp.operator) ? sp.operator : undefined;
  const draft = sp.draft && UUID.test(sp.draft) ? sp.draft : undefined;
  const cycle = sp.cycle === "annual" ? "annual" : "monthly";
  const on = sp.on && /^\d{4}-\d{2}-\d{2}$/.test(sp.on) ? sp.on : undefined;
  const promo = sp.promo && /^[A-Za-z0-9]{4,20}$/.test(sp.promo) ? sp.promo : undefined;

  const plans = ((await listBillingPlans({ client })).data ?? []).filter((p) => p.key !== "free");
  const plan = plans.find((p) => p.key === sp.plan)?.key ?? plans[0]?.key ?? "basic";
  const planName = (k: string) => {
    const p = plans.find((x) => x.key === k);
    return p ? (locale === "te" ? p.name_te : p.name_en) : k;
  };
  const [found, draftRule, result] = await Promise.all([
    q.length >= 2 ? listPricingOwners({ client, query: { q, limit: 10 } }) : null,
    draft ? getPricingRule({ client, path: { rule_id: draft } }) : null,
    operator
      ? priceCheck({
          client,
          body: {
            operator_id: operator,
            plan_key: plan,
            cycle,
            on: on ?? null,
            promo_code: promo ?? null,
            with_draft_id: draft ?? null,
          },
        })
      : null,
  ]);
  const check = result?.data;
  const keep = { operator, plan, cycle, on, promo, draft };

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/pricing"
      title={t(locale, "admin.nav.pricing")}
      error={result?.error ? errorCode(problemCode(result.error)) : null}
    >
      <PricingTabs locale={locale} current="check" />
      <p className="text-small text-ink-muted">{t(locale, "admin.pr.checkHelp")}</p>
      {draftRule?.data && (
        <p className="rounded-card bg-warn-bg px-3 py-2 text-warn-text">
          {t(locale, "admin.pr.withDraft", { name: draftRule.data.name })}
        </p>
      )}

      <form className="flex flex-wrap gap-2" action="/pricing/check">
        {Object.entries({ ...keep, operator: undefined }).map(([k, v]) =>
          v ? <input key={k} type="hidden" name={k} value={v} /> : null,
        )}
        <input
          name="q"
          defaultValue={q}
          minLength={2}
          placeholder={t(locale, "admin.pr.findOwner")}
          aria-label={t(locale, "admin.pr.findOwner")}
          className={`${input} flex-1`}
        />
        <button type="submit" className={btn.secondary}>
          {t(locale, "admin.find")}
        </button>
      </form>
      {found?.data?.items.length === 0 && <Empty locale={locale} />}
      {found?.data && found.data.items.length > 0 && (
        <ul className="flex flex-wrap gap-2">
          {found.data.items.map((o) => (
            <li key={o.operator_id}>
              <Link
                href={withQuery("/pricing/check", { ...keep, operator: o.operator_id })}
                className="flex min-h-11 items-center rounded-chip border border-line-input px-4 no-underline"
              >
                {o.name}
              </Link>
            </li>
          ))}
        </ul>
      )}

      {!operator ? (
        <p>{t(locale, "admin.pr.pickOwner")}</p>
      ) : (
        <form className="flex flex-wrap items-end gap-3" action="/pricing/check">
          <input type="hidden" name="operator" value={operator} />
          {draft && <input type="hidden" name="draft" value={draft} />}
          <label className="flex flex-col gap-1 text-small">
            {t(locale, "admin.pr.plan")}
            <select name="plan" defaultValue={plan} className={input}>
              {plans.map((p) => (
                <option key={p.key} value={p.key}>
                  {planName(p.key)}
                </option>
              ))}
            </select>
          </label>
          <label className="flex flex-col gap-1 text-small">
            {t(locale, "admin.pr.cycle")}
            <select name="cycle" defaultValue={cycle} className={input}>
              <option value="monthly">{cycleText(locale, "monthly")}</option>
              <option value="annual">{cycleText(locale, "annual")}</option>
            </select>
          </label>
          <label className="flex flex-col gap-1 text-small">
            {t(locale, "admin.pr.on")}
            <input name="on" type="date" defaultValue={on ?? ""} className={input} />
          </label>
          <label className="flex flex-col gap-1 text-small">
            {t(locale, "admin.pr.promoCode")}
            <input
              name="promo"
              pattern="[A-Za-z0-9]{4,20}"
              defaultValue={promo ?? ""}
              className={`${input} w-40 uppercase`}
            />
          </label>
          <button type="submit" className={btn.primary}>
            {t(locale, "admin.pr.run")}
          </button>
        </form>
      )}

      {check && (
        <Card>
          <p className="font-semibold">
            {t(locale, "admin.pr.facts", {
              name: check.owner.name,
              beds: check.owner.beds,
              band: bandText(locale, check.owner.band),
              overridden: check.owner.band_overridden ? t(locale, "admin.pr.factsByHand") : "",
              date: day(check.owner.joined_on),
            })}
          </p>
          <p className="text-small text-ink-muted">
            {t(locale, "admin.pr.factsPlaces", {
              places:
                [
                  ...check.owner.states,
                  ...check.owner.localities,
                  ...check.owner.property_types,
                ].join(" · ") || "—",
            })}
          </p>
          <ol className="flex list-decimal flex-col gap-1 pl-6">
            {check.steps.map((s, i) => {
              const amount = money(s.price_paise ?? 0);
              const rule = s.rule_name ?? "";
              const text = s.code.startsWith("skip.")
                ? t(locale, "admin.pr.step.skip", {
                    rule,
                    why: t(locale, `admin.pr.${s.code}` as MessageKey),
                  })
                : t(locale, `admin.pr.step.${s.code}` as MessageKey, { rule, amount });
              return (
                <li
                  key={`${s.code}-${s.rule_id ?? i}`}
                  className={s.code.startsWith("skip.") ? "text-ink-muted" : ""}
                >
                  {text}
                </li>
              );
            })}
          </ol>
          <p className="tabular-nums">
            {t(locale, "admin.pr.gstLine", { amount: money(check.gst_paise) })} ·{" "}
            <b>{t(locale, "admin.pr.totalLine", { amount: money(check.total_paise) })}</b> ·{" "}
            {planName(check.plan_key)} ({cycleText(locale, check.cycle)}) · {day(check.on)}
          </p>
          {check.free_until && (
            <p>{t(locale, "admin.pr.noChargeUntil", { date: day(check.free_until) })}</p>
          )}
        </Card>
      )}
    </AdminShell>
  );
}
