import {
  adminLocalities,
  getPricingRule,
  listBillingPlans,
  listCities,
  listPricingOwners,
  listPropertyTypes,
  priceCheck,
  problemCode,
  type HypotheticalOwner,
} from "@nivasgo/api-client";
import { t, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { AdminShell } from "@/components/AdminShell";
import { BANDS, PricingTabs, bandText, cycleText, day, money } from "@/components/pricing";
import { Card, Empty, Tabs, btn, input, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";
import { DateField } from "@/components/DateField";

const UUID = /^[0-9a-f-]{36}$/i;
const DATE = /^\d{4}-\d{2}-\d{2}$/;
const SLUG = /^[a-z0-9-]{1,60}$/;

/**
 * Price check, step by step (docs/adr/0031): the owner's facts, every active rule and why it does or
 * doesn't apply, the winner, stackable rules, the price and GST. For a real owner (today's facts) or a
 * hypothetical one (state, city, locality, size category, place type, join date). Read-only; finance can
 * use it too.
 */
export default async function PriceCheckPage({
  searchParams,
}: {
  searchParams: Promise<{
    mode?: string;
    q?: string;
    operator?: string;
    plan?: string;
    cycle?: string;
    on?: string;
    promo?: string;
    draft?: string;
    state?: string;
    city?: string;
    locality?: string;
    band?: string;
    type?: string;
    joined?: string;
  }>;
}) {
  const { user, locale, client } = await adminPage("/pricing");
  const sp = await searchParams;
  const mode = sp.mode === "hypothetical" ? "hypothetical" : "real";
  const q = (sp.q ?? "").slice(0, 60);
  const operator = sp.operator && UUID.test(sp.operator) ? sp.operator : undefined;
  const draft = sp.draft && UUID.test(sp.draft) ? sp.draft : undefined;
  const cycle = sp.cycle === "annual" ? "annual" : "monthly";
  const on = sp.on && DATE.test(sp.on) ? sp.on : undefined;
  const promo = sp.promo && /^[A-Za-z0-9]{4,20}$/.test(sp.promo) ? sp.promo : undefined;

  const [plansRes, citiesRes, typesRes] = await Promise.all([
    listBillingPlans({ client }),
    listCities({ client }),
    listPropertyTypes({ client }),
  ]);
  const plans = (plansRes.data ?? []).filter((p) => p.key !== "free");
  const cities = citiesRes.data ?? [];
  const types = typesRes.data ?? [];
  const states = [...new Set(cities.map((c) => c.state))].sort();
  const plan = plans.find((p) => p.key === sp.plan)?.key ?? plans[0]?.key ?? "basic";
  const planName = (k: string) => {
    const p = plans.find((x) => x.key === k);
    return p ? (locale === "te" ? p.name_te : p.name_en) : k;
  };
  const cityName = (slug: string) => {
    const c = cities.find((x) => x.slug === slug);
    return c ? (locale === "te" ? c.name_te : c.name) : slug;
  };
  const typeName = (key: string) => {
    const p = types.find((x) => x.key === key);
    return p ? (locale === "te" ? p.label_te : p.label_en) : key;
  };

  // A hypothetical owner: every input from the form (the API checks that the places fit together).
  const state = sp.state && states.includes(sp.state) ? sp.state : undefined;
  const city = sp.city && SLUG.test(sp.city) ? sp.city : undefined;
  const locality = sp.locality && UUID.test(sp.locality) ? sp.locality : undefined;
  const band = BANDS.find((b) => b === sp.band);
  const type = sp.type && SLUG.test(sp.type.replaceAll("_", "-")) ? sp.type : undefined;
  const joined = sp.joined && DATE.test(sp.joined) ? sp.joined : undefined;
  const hypothetical: HypotheticalOwner | null =
    mode === "hypothetical" && state && band && joined
      ? {
          state,
          city_slug: city ?? null,
          locality_id: locality ?? null,
          band,
          property_type: type ?? null,
          joined_on: joined,
        }
      : null;

  const localities =
    mode === "hypothetical"
      ? await Promise.all(
          cities.map(async (c) => ({
            city: c,
            items: (await adminLocalities({ client, query: { city: c.slug } })).data ?? [],
          })),
        )
      : [];
  const [found, draftRule, result] = await Promise.all([
    mode === "real" && q.length >= 2
      ? listPricingOwners({ client, query: { q, limit: 10 } })
      : null,
    draft ? getPricingRule({ client, path: { rule_id: draft } }) : null,
    (mode === "real" && operator) || hypothetical
      ? priceCheck({
          client,
          body: {
            operator_id: mode === "real" ? (operator ?? null) : null,
            hypothetical: mode === "hypothetical" ? hypothetical : null,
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

  const planFields = (
    <>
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
        <DateField locale={locale} name="on" defaultValue={on ?? ""} className={input} />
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
    </>
  );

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
      <Tabs
        locale={locale}
        label={t(locale, "admin.pr.checkMode")}
        current={mode}
        tabs={[
          {
            key: "real",
            href: withQuery("/pricing/check", { draft }),
            text: "admin.pr.modeReal",
          },
          {
            key: "hypothetical",
            href: withQuery("/pricing/check", { mode: "hypothetical", draft }),
            text: "admin.pr.modeHypothetical",
          },
        ]}
      />
      {draftRule?.data && (
        <p className="rounded-card bg-warn-bg px-3 py-2 text-warn-text">
          {t(locale, "admin.pr.withDraft", { name: draftRule.data.name })}
        </p>
      )}

      {mode === "real" ? (
        <>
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
              {planFields}
              <button type="submit" className={btn.primary}>
                {t(locale, "admin.pr.run")}
              </button>
            </form>
          )}
        </>
      ) : (
        <form className="flex flex-col gap-3" action="/pricing/check">
          <input type="hidden" name="mode" value="hypothetical" />
          {draft && <input type="hidden" name="draft" value={draft} />}
          <p className="text-small text-ink-muted">{t(locale, "admin.pr.hypoHelp")}</p>
          <div className="flex flex-wrap items-end gap-3">
            <label className="flex flex-col gap-1 text-small">
              {t(locale, "admin.pr.hypoState")}
              <select name="state" required defaultValue={state ?? ""} className={input}>
                <option value="" disabled>
                  {t(locale, "admin.pr.choose")}
                </option>
                {states.map((s) => (
                  <option key={s} value={s}>
                    {s}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-small">
              {t(locale, "admin.pr.hypoCity")}
              <select name="city" defaultValue={city ?? ""} className={input}>
                <option value="">{t(locale, "admin.pr.anyCity")}</option>
                {states.map((s) => (
                  <optgroup key={s} label={s}>
                    {cities
                      .filter((c) => c.state === s)
                      .map((c) => (
                        <option key={c.slug} value={c.slug}>
                          {cityName(c.slug)}
                        </option>
                      ))}
                  </optgroup>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-small">
              {t(locale, "admin.pr.hypoLocality")}
              <select
                name="locality"
                defaultValue={locality ?? ""}
                className={`${input} max-w-full`}
              >
                <option value="">{t(locale, "admin.pr.anyLocality")}</option>
                {localities.map(({ city: c, items }) =>
                  items.length ? (
                    <optgroup key={c.slug} label={cityName(c.slug)}>
                      {items.map((l) => (
                        <option key={l.id} value={l.id}>
                          {locale === "te" && l.name_te ? l.name_te : l.name}
                        </option>
                      ))}
                    </optgroup>
                  ) : null,
                )}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-small">
              {t(locale, "admin.pr.hypoBand")}
              <select name="band" required defaultValue={band ?? "small"} className={input}>
                {BANDS.map((b) => (
                  <option key={b} value={b}>
                    {bandText(locale, b)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-small">
              {t(locale, "admin.pr.hypoType")}
              <select name="type" defaultValue={type ?? ""} className={input}>
                <option value="">{t(locale, "admin.pr.anyType")}</option>
                {types.map((p) => (
                  <option key={p.key} value={p.key}>
                    {typeName(p.key)}
                  </option>
                ))}
              </select>
            </label>
            <label className="flex flex-col gap-1 text-small">
              {t(locale, "admin.pr.hypoJoined")}
              <DateField
                locale={locale}
                name="joined"
                required
                defaultValue={joined ?? ""}
                className={input}
              />
            </label>
          </div>
          <div className="flex flex-wrap items-end gap-3">
            {planFields}
            <button type="submit" className={btn.primary}>
              {t(locale, "admin.pr.run")}
            </button>
          </div>
        </form>
      )}

      {check && (
        <Card>
          <p className="font-semibold">
            {check.owner.hypothetical
              ? t(locale, "admin.pr.factsHypo", {
                  band: bandText(locale, check.owner.band),
                  date: day(locale, check.owner.joined_on),
                })
              : t(locale, "admin.pr.facts", {
                  name: check.owner.name ?? "",
                  beds: check.owner.beds ?? 0,
                  band: bandText(locale, check.owner.band),
                  overridden: check.owner.band_overridden ? t(locale, "admin.pr.factsByHand") : "",
                  date: day(locale, check.owner.joined_on),
                })}
          </p>
          <p className="text-small text-ink-muted">
            {t(locale, "admin.pr.factsPlaces", {
              places:
                [
                  ...check.owner.states,
                  ...check.owner.city_slugs.map(cityName),
                  ...check.owner.localities,
                  ...check.owner.property_types.map(typeName),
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
            {planName(check.plan_key)} ({cycleText(locale, check.cycle)}) · {day(locale, check.on)}
          </p>
          {check.free_until && (
            <p>{t(locale, "admin.pr.noChargeUntil", { date: day(locale, check.free_until) })}</p>
          )}
        </Card>
      )}
    </AdminShell>
  );
}
