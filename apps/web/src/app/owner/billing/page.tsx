import { getMyPlan, type PlanOption } from "@nivasgo/api-client";
import {
  errorMessage,
  formatPaise,
  planFeatureText,
  planLimitLines,
  t,
  type MessageKey,
} from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { choosePlanAction, payInvoiceAction, setAutopayAction } from "@/app/owner/billing/actions";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PlanLimitBanner } from "@/components/owner/PlanLimit";
import { Alert, Card, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.billing"), robots: { index: false, follow: false } };
}

/** Money with paise when there are any (GST makes ₹234.82); whole rupees otherwise. */
function money(paise: number): string {
  if (paise % 100 === 0) return formatPaise(paise);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
  }).format(paise / 100);
}

/** "2 Dec 2026" for an ISO date, as an IST calendar day. */
function day(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(`${iso.slice(0, 10)}T12:00:00+05:30`));
}

const DONE = ["now", "next_bill", "cancelled_change", "same", "paid", "autopay"] as const;

/**
 * Plan & billing (docs/adr/0031): the owner's plan and price, when a no-charge period ends, the next bill,
 * changing plan, automatic payment and GST invoices. Owners only. Never locks the listing or residents' data.
 */
export default async function BillingPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/billing");
  if (!ctx.isOwner) redirect("/owner");
  const sp = await searchParams;
  const operatorId = ctx.property?.operator_id ?? "";
  const { data: plan } = await getMyPlan({
    client: await sessionClient(WEB_SESSION),
    headers: operatorId ? { "x-operator-id": operatorId } : undefined,
  });
  const done = DONE.find((d) => d === sp.done);
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;

  const name = (o: Pick<PlanOption, "name_en" | "name_te">) =>
    locale === "te" ? o.name_te : o.name_en;
  const nameOf = (key: string) => {
    const o = plan?.options.find((x) => x.plan_key === key);
    return o ? name(o) : key;
  };
  const cycleText = (c: string) => t(locale, `billing.cycle.${c}` as MessageKey);
  const priceText = (paise: number, cycle: string) =>
    paise === 0
      ? t(locale, "billing.noCharge")
      : t(locale, cycle === "annual" ? "billing.priceYear" : "billing.priceMonth", {
          amount: money(paise),
        });
  const byPlan = new Map<string, PlanOption[]>();
  for (const o of plan?.options ?? [])
    byPlan.set(o.plan_key, [...(byPlan.get(o.plan_key) ?? []), o]);

  return (
    <OwnerShell ctx={ctx} locale={locale} active="billing">
      <PageHeader title={t(locale, "oc.nav.billing")} />
      {done && <Alert tone="ok">{t(locale, `billing.done.${done}`)}</Alert>}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      {!plan ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          {plan.status === "grace" && (
            <Alert tone="warn">
              {t(locale, "billing.grace", {
                date: day(plan.grace_until),
                plan: nameOf(plan.plan_key),
                fallback: nameOf("free"),
              })}
            </Alert>
          )}
          <PlanLimitBanner locale={locale} planName={nameOf(plan.plan_key)} limits={plan.limits} />
          {plan.increase && (
            <Alert tone="info">
              {t(locale, "billing.increase", {
                amount: money(plan.increase.price_paise ?? 0),
                date: day(plan.increase.from),
              })}
            </Alert>
          )}

          <Card title={t(locale, "billing.yourPlan")} id="plan" icon="star">
            <p className="flex flex-wrap items-center gap-2">
              <b className="type-h3">{nameOf(plan.plan_key)}</b>
              {plan.plan_key !== "free" && (
                <StatusPill tone="neutral">{cycleText(plan.cycle)}</StatusPill>
              )}
            </p>
            <p className="type-h3 tabular-nums">{priceText(plan.price_paise, plan.cycle)}</p>
            {plan.free_until && (
              <p>{t(locale, "billing.noChargeUntil", { date: day(plan.free_until) })}</p>
            )}
            {plan.next_bill ? (
              <p className="tabular-nums">
                {t(locale, "billing.nextBill", {
                  date: day(plan.next_bill.on),
                  amount: money(plan.next_bill.total_paise),
                })}
              </p>
            ) : (
              <p className="text-ink-muted">{t(locale, "billing.noBills")}</p>
            )}
            {plan.period_end && plan.plan_key !== "free" && (
              <p className="text-small text-ink-muted">
                {t(locale, "billing.periodEnds", { date: day(plan.period_end) })}
              </p>
            )}
            {plan.pending_plan_key && (
              <div className="flex flex-wrap items-center gap-3">
                <p>
                  {t(locale, "billing.pending", {
                    plan: nameOf(plan.pending_plan_key),
                    cycle: cycleText(plan.pending_cycle ?? plan.cycle),
                    date: day(plan.period_end),
                  })}
                </p>
                <form action={choosePlanAction.bind(null, operatorId)}>
                  <input type="hidden" name="plan_key" value={plan.plan_key} />
                  <input type="hidden" name="cycle" value={plan.cycle} />
                  <button type="submit" className={btn.secondary}>
                    {t(locale, "billing.keepCurrent")}
                  </button>
                </form>
              </div>
            )}
          </Card>

          <Card title={t(locale, "billing.choose")} id="plans" icon="chart">
            <p className="text-small text-ink-muted">{t(locale, "billing.chooseHelp")}</p>
            <p className="text-small text-ink-muted">{t(locale, "billing.limitsHelp")}</p>
            <p className="text-small text-ink-muted">{t(locale, "billing.annualSaves")}</p>
            <ul className="grid gap-3 md:grid-cols-2 xl:grid-cols-4">
              {[...byPlan.entries()].map(([key, opts], i, all) => {
                const current = opts.some((o) => o.current);
                const first = opts[0]!;
                // The short compare list: what this plan adds to the one before it (or all it includes).
                const prev = i > 0 ? all[i - 1]![1][0]! : null;
                const adds = prev && prev.features.every((f) => first.features.includes(f));
                const shown = adds
                  ? first.features.filter((f) => !prev.features.includes(f))
                  : first.features;
                return (
                  <li
                    key={key}
                    className={`flex flex-col gap-3 rounded-photo p-4 ${
                      current ? "bg-surface ring-2 ring-accent-text" : "bg-surface"
                    }`}
                  >
                    <p className="flex flex-wrap items-center gap-2">
                      <b className="type-h3">{name(first)}</b>
                      {current && (
                        <StatusPill tone="neutral">{t(locale, "billing.current")}</StatusPill>
                      )}
                    </p>
                    <form
                      action={choosePlanAction.bind(null, operatorId)}
                      className="flex flex-1 flex-col gap-3"
                    >
                      <input type="hidden" name="plan_key" value={key} />
                      {key === "free" ? (
                        <>
                          <input type="hidden" name="cycle" value="monthly" />
                          <p>{t(locale, "billing.noCharge")}</p>
                        </>
                      ) : (
                        <fieldset className="flex flex-col gap-1" aria-label={name(first)}>
                          {opts.map((o) => (
                            <label key={o.cycle} className="flex min-h-11 items-start gap-2 py-1">
                              <input
                                type="radio"
                                name="cycle"
                                value={o.cycle}
                                defaultChecked={current ? o.current : o.cycle === "monthly"}
                                className="mt-1 size-5 shrink-0"
                              />
                              <span className="flex flex-col">
                                <span className="tabular-nums">
                                  {cycleText(o.cycle)}: {priceText(o.price_paise, o.cycle)}
                                </span>
                                {o.price_paise < o.list_paise && (
                                  <span className="text-small text-ink-muted line-through">
                                    {t(locale, "billing.listWas", { amount: money(o.list_paise) })}
                                  </span>
                                )}
                                {o.free_until && (
                                  <span className="text-small">
                                    {t(locale, "billing.noChargeUntil", {
                                      date: day(o.free_until),
                                    })}
                                  </span>
                                )}
                                {o.total_paise > 0 && (
                                  <span className="text-small text-ink-muted tabular-nums">
                                    {t(locale, "billing.withGst", { amount: money(o.total_paise) })}
                                  </span>
                                )}
                              </span>
                            </label>
                          ))}
                        </fieldset>
                      )}
                      <div className="flex flex-col gap-1 border-t border-line pt-3 text-small">
                        {shown.length > 0 && (
                          <>
                            <p className="font-semibold">
                              {adds && prev
                                ? t(locale, "billing.plus", { plan: name(prev) })
                                : t(locale, "billing.includes")}
                            </p>
                            <ul className="flex list-disc flex-col gap-1 pl-5">
                              {shown.map((f) => (
                                <li key={f}>{planFeatureText(locale, f)}</li>
                              ))}
                            </ul>
                          </>
                        )}
                        <ul className="flex flex-col gap-1 text-ink-muted">
                          {planLimitLines(locale, first).map((line) => (
                            <li key={line}>{line}</li>
                          ))}
                        </ul>
                      </div>
                      {key !== "free" && (
                        <label className="flex flex-col gap-1 text-small">
                          {t(locale, "billing.promo")}
                          <input
                            name="promo_code"
                            pattern="[A-Za-z0-9]{4,20}"
                            autoComplete="off"
                            className={`${input} uppercase`}
                          />
                        </label>
                      )}
                      {/* The plan you are on is never offered again; a paid plan can still change its billing. */}
                      {!current ? (
                        <button type="submit" className={`${btn.primary} mt-auto`}>
                          {t(locale, "billing.chooseThis", { plan: name(first) })}
                        </button>
                      ) : opts.length > 1 ? (
                        <button type="submit" className={`${btn.secondary} mt-auto`}>
                          {t(locale, "billing.changeCycle")}
                        </button>
                      ) : (
                        <p className="mt-auto text-small text-ink-muted">
                          {t(locale, "billing.onThisPlan")}
                        </p>
                      )}
                    </form>
                  </li>
                );
              })}
            </ul>
          </Card>

          <Card title={t(locale, "billing.payBy")} icon="card">
            {!plan.online_available && <Alert tone="info">{t(locale, "billing.onlineSoon")}</Alert>}
            <form action={setAutopayAction.bind(null, operatorId)} className="flex flex-col gap-2">
              <fieldset className="flex flex-col gap-1" disabled={!plan.online_available}>
                {(["off", "upi_autopay", "card"] as const).map((m) => (
                  <label key={m} className="flex min-h-11 items-center gap-2">
                    <input
                      type="radio"
                      name="method"
                      value={m}
                      defaultChecked={plan.autopay === m}
                      className="size-5"
                    />
                    {t(locale, `billing.autopay.${m}`)}
                  </label>
                ))}
              </fieldset>
              <p className="text-small text-ink-muted">{t(locale, "billing.autopayHelp")}</p>
              {plan.online_available && (
                <button type="submit" className={`${btn.secondary} self-start`}>
                  {t(locale, "billing.save")}
                </button>
              )}
            </form>
          </Card>

          <Card title={t(locale, "billing.invoices")} icon="book">
            {plan.invoices.length === 0 ? (
              <p className="text-ink-muted">{t(locale, "billing.noInvoices")}</p>
            ) : (
              <ul className="flex flex-col divide-y divide-line">
                {plan.invoices.map((inv) => (
                  <li
                    key={inv.id}
                    className="flex flex-wrap items-center justify-between gap-3 py-3"
                  >
                    <div className="flex min-w-0 flex-col gap-1">
                      <p className="flex flex-wrap items-center gap-2">
                        <b className="tabular-nums">{inv.number}</b>
                        <StatusPill
                          tone={
                            inv.status === "due"
                              ? "pending"
                              : inv.status === "void"
                                ? "issue"
                                : "neutral"
                          }
                        >
                          {t(locale, `billing.inv.${inv.status}`)}
                        </StatusPill>
                      </p>
                      <p className="text-small tabular-nums">
                        {t(locale, "billing.invoiceLine", {
                          period: `${day(inv.period_start)} – ${day(inv.period_end)}`,
                          plan: `${nameOf(inv.plan_key)} (${cycleText(inv.cycle)})`,
                          amount: money(inv.total_paise),
                        })}
                      </p>
                      {inv.status === "due" && (
                        <p className="text-small text-warn-text">
                          {t(locale, "billing.dueOn", { date: day(inv.due_on) })}
                        </p>
                      )}
                      {inv.status === "void" && (
                        <p className="text-small text-ink-muted">
                          {t(locale, "billing.voidWhy", { plan: nameOf("free") })}
                        </p>
                      )}
                    </div>
                    <div className="flex flex-wrap gap-2">
                      <a
                        href={`/owner/billing/invoices/${inv.id}?language=${locale === "te" ? "te" : "en"}${
                          operatorId ? `&operator=${operatorId}` : ""
                        }`}
                        className={btn.secondary}
                      >
                        {t(locale, "billing.download")}
                      </a>
                      {inv.status === "due" && plan.online_available && (
                        <form action={payInvoiceAction.bind(null, operatorId, inv.id)}>
                          <button type="submit" className={btn.primary}>
                            {t(locale, "billing.pay", { amount: money(inv.total_paise) })}
                          </button>
                        </form>
                      )}
                    </div>
                  </li>
                ))}
              </ul>
            )}
          </Card>
        </>
      )}
    </OwnerShell>
  );
}
