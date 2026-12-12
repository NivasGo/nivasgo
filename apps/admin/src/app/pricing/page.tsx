import { listBillingBands, listBillingPlans, listPricingOwners } from "@nivasgo/api-client";
import { PLAN_FEATURES, planFeatureText, planLimitLines, t } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import {
  setOwnerBandAction,
  updateBandsAction,
  updatePlanAction,
  updatePlanIncludesAction,
} from "@/app/pricing/actions";
import { AdminShell } from "@/components/AdminShell";
import { BANDS, PricingTabs, bandText, day, money } from "@/components/pricing";
import { Card, Empty, Pager, StatusPill, btn, input, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

/** Owner pricing: plans (list prices) and size categories with per-owner overrides (docs/adr/0031). */
export default async function PricingPage({
  searchParams,
}: {
  searchParams: Promise<{ view?: string; q?: string; cursor?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/pricing");
  const sp = await searchParams;
  const view = sp.view === "categories" ? "categories" : "plans";
  const canChange = hasRole(user, "platform_admin");
  const plans = (await listBillingPlans({ client })).data ?? [];
  const planName = Object.fromEntries(
    plans.map((p) => [p.key, locale === "te" ? p.name_te : p.name_en]),
  );

  const shell = (children: React.ReactNode) => (
    <AdminShell
      locale={locale}
      user={user}
      current="/pricing"
      title={t(locale, "admin.nav.pricing")}
      error={errorCode(sp.error)}
    >
      <PricingTabs locale={locale} current={view} />
      {!canChange && <p className="text-small text-ink-muted">{t(locale, "admin.pr.viewOnly")}</p>}
      {children}
    </AdminShell>
  );

  if (view === "plans") {
    return shell(
      <>
        <p className="text-small text-ink-muted">{t(locale, "admin.pr.plansHelp")}</p>
        <p className="text-small text-ink-muted">{t(locale, "admin.pr.includesHelp")}</p>
        <ul className="grid gap-3 md:grid-cols-2">
          {plans.map((p) => (
            <li key={p.key}>
              <Card className="h-full">
                <p className="flex flex-wrap items-center gap-2">
                  <b className="type-h3">{planName[p.key]}</b>
                  {!p.active && (
                    <StatusPill tone="pending">{t(locale, "admin.pr.notOffered")}</StatusPill>
                  )}
                </p>
                <p className="tabular-nums">
                  {t(locale, "admin.pr.perMonth", { amount: money(p.monthly_paise) })} ·{" "}
                  {t(locale, "admin.pr.perYear", { amount: money(p.annual_paise) })}
                </p>
                <p className="text-small text-ink-muted">
                  {t(locale, "admin.pr.ownersOn", { n: p.owners })}
                </p>
                {canChange && p.key !== "free" && (
                  <form
                    action={updatePlanAction.bind(null, p.key)}
                    aria-label={`${planName[p.key]}: ${t(locale, "admin.pr.priceTitle")}`}
                    className="flex flex-wrap items-end gap-2"
                  >
                    <label className="flex w-32 flex-col gap-1 text-small">
                      {t(locale, "admin.pr.monthly")}
                      <input
                        name="monthly"
                        type="number"
                        min={0}
                        step={1}
                        required
                        defaultValue={p.monthly_paise / 100}
                        className={input}
                      />
                    </label>
                    <label className="flex w-36 flex-col gap-1 text-small">
                      {t(locale, "admin.pr.annual")}
                      <input
                        name="annual"
                        type="number"
                        min={0}
                        step={1}
                        required
                        defaultValue={p.annual_paise / 100}
                        className={input}
                      />
                    </label>
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        name="active"
                        type="checkbox"
                        defaultChecked={p.active}
                        className="size-5"
                      />
                      {t(locale, "admin.pr.offered")}
                    </label>
                    <button type="submit" className={btn.primary}>
                      {t(locale, "admin.save")}
                    </button>
                  </form>
                )}
                <h3 className="font-semibold">{t(locale, "admin.pr.includesTitle")}</h3>
                {canChange ? (
                  <form
                    action={updatePlanIncludesAction.bind(null, p.key)}
                    aria-label={`${planName[p.key]}: ${t(locale, "admin.pr.includesTitle")}`}
                    className="flex flex-col gap-2"
                  >
                    <ul className="flex flex-col">
                      {PLAN_FEATURES.map((f) => (
                        <li key={f}>
                          <label className="flex min-h-11 items-center gap-2">
                            <input
                              name="features"
                              value={f}
                              type="checkbox"
                              defaultChecked={p.features.includes(f)}
                              className="size-5 shrink-0"
                            />
                            {planFeatureText(locale, f)}
                          </label>
                        </li>
                      ))}
                    </ul>
                    <div className="flex flex-wrap items-end gap-2">
                      {(
                        [
                          ["max_properties", "admin.pr.maxProperties", 1],
                          ["max_beds", "admin.pr.maxBeds", 1],
                          ["max_team", "admin.pr.maxTeam", 0],
                        ] as const
                      ).map(([name, label, min]) => (
                        <label key={name} className="flex w-40 flex-col gap-1 text-small">
                          {t(locale, label)}
                          <input
                            name={name}
                            type="number"
                            min={min}
                            step={1}
                            defaultValue={p[name] ?? ""}
                            placeholder={t(locale, "admin.pr.noLimit")}
                            className={input}
                          />
                        </label>
                      ))}
                      <button type="submit" className={btn.secondary}>
                        {t(locale, "admin.pr.saveIncludes")}
                      </button>
                    </div>
                  </form>
                ) : (
                  <ul className="flex list-disc flex-col gap-1 pl-5">
                    {p.features.map((f) => (
                      <li key={f}>{planFeatureText(locale, f)}</li>
                    ))}
                    {planLimitLines(locale, p).map((line) => (
                      <li key={line}>{line}</li>
                    ))}
                  </ul>
                )}
              </Card>
            </li>
          ))}
        </ul>
      </>,
    );
  }

  const q = (sp.q ?? "").slice(0, 60);
  const [{ data: bands }, { data: owners }] = await Promise.all([
    listBillingBands({ client }),
    listPricingOwners({
      client,
      query: { q: q.length >= 2 ? q : undefined, cursor: sp.cursor, limit: 25 },
    }),
  ]);
  const small = bands?.find((b) => b.key === "small");
  const medium = bands?.find((b) => b.key === "medium");

  return shell(
    <>
      <p className="text-small text-ink-muted">{t(locale, "admin.pr.catHelp")}</p>
      <ul className="grid gap-3 sm:grid-cols-3">
        {(bands ?? []).map((b) => (
          <li key={b.key}>
            <Card className="h-full">
              <b className="type-h3">{bandText(locale, b.key)}</b>
              <p className="tabular-nums">
                {b.max_beds == null
                  ? t(locale, "admin.pr.bandOpen", { min: b.min_beds })
                  : t(locale, "admin.pr.bandRange", { min: b.min_beds, max: b.max_beds })}
              </p>
              <p className="text-small text-ink-muted">
                {t(locale, "admin.pr.ownersIn", { n: b.owners })}
              </p>
            </Card>
          </li>
        ))}
      </ul>
      {canChange && small && medium && (
        <form action={updateBandsAction} className="flex flex-wrap items-end gap-2">
          <label className="flex w-44 flex-col gap-1 text-small">
            {t(locale, "admin.pr.smallMax")}
            <input
              name="small_max"
              type="number"
              min={1}
              required
              defaultValue={small.max_beds ?? 20}
              className={input}
            />
          </label>
          <label className="flex w-44 flex-col gap-1 text-small">
            {t(locale, "admin.pr.mediumMax")}
            <input
              name="medium_max"
              type="number"
              min={2}
              required
              defaultValue={medium.max_beds ?? 60}
              className={input}
            />
          </label>
          <button type="submit" className={btn.primary}>
            {t(locale, "admin.save")}
          </button>
          <p className="basis-full text-small text-ink-muted">{t(locale, "admin.pr.largeAbove")}</p>
        </form>
      )}

      <h2 className="type-h3">{t(locale, "admin.pr.ownersTitle")}</h2>
      <form className="flex flex-wrap gap-2" action="/pricing">
        <input type="hidden" name="view" value="categories" />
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
      {owners?.items.length === 0 && <Empty locale={locale} />}
      <ul className="flex flex-col gap-3">
        {(owners?.items ?? []).map((o) => (
          <li key={o.operator_id}>
            <Card>
              <p className="flex flex-wrap items-center gap-2">
                <b>{o.name}</b>
                <StatusPill tone={o.band_override ? "pending" : "neutral"}>
                  {bandText(locale, o.band)}
                </StatusPill>
              </p>
              <p className="text-small text-ink-muted">
                {t(locale, "admin.pr.ownerLine", {
                  beds: o.beds,
                  plan: planName[o.plan_key] ?? o.plan_key,
                  date: day(locale, o.joined_on),
                })}
                {o.cities.length > 0 && ` · ${o.cities.join(", ")}`}
              </p>
              {o.band_override_reason && (
                <p className="text-small">
                  {t(locale, "admin.pr.byHand", { reason: o.band_override_reason })}
                </p>
              )}
              {o.over_limit_since && (
                <p className="text-small text-warn-text">
                  {t(locale, "admin.pr.overSince", { date: day(locale, o.over_limit_since) })}
                </p>
              )}
              {canChange && (
                <form
                  action={setOwnerBandAction.bind(null, o.operator_id)}
                  className="flex flex-wrap gap-2"
                >
                  <select
                    name="band"
                    defaultValue={o.band_override ?? ""}
                    aria-label={t(locale, "admin.pr.categories")}
                    className={input}
                  >
                    <option value="">{t(locale, "admin.pr.byBeds")}</option>
                    {BANDS.map((b) => (
                      <option key={b} value={b}>
                        {bandText(locale, b)}
                      </option>
                    ))}
                  </select>
                  <input
                    name="reason"
                    minLength={5}
                    maxLength={300}
                    placeholder={t(locale, "admin.pr.reason")}
                    aria-label={t(locale, "admin.pr.reason")}
                    className={`${input} flex-1 basis-64`}
                  />
                  <button type="submit" className={btn.secondary}>
                    {t(locale, "admin.pr.setCategory")}
                  </button>
                </form>
              )}
            </Card>
          </li>
        ))}
      </ul>
      <Pager
        locale={locale}
        href={
          owners?.next_cursor
            ? withQuery("/pricing", { view: "categories", q, cursor: owners.next_cursor })
            : null
        }
      />
    </>,
  );
}
