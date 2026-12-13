import {
  adminGatewayRules,
  gatewayRuleApplies,
  listCities,
  type GatewayRule,
  type GatewayRuleApplies,
  type OperatorAccount,
} from "@nivasgo/api-client";
import {
  RULE_REASONS,
  formatDayMonth,
  ruleReason,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { addGatewayRuleAction, endGatewayRuleAction } from "@/app/actions";
import { Card, ReasonForm, StatusPill, btn, input } from "@/components/ui";

type Client = NonNullable<Parameters<typeof adminGatewayRules>[0]>["client"];
const PURPOSES = ["booking_amount", "rent", "deposit"] as const;
type Purpose = (typeof PURPOSES)[number];

const day = (locale: Locale, iso: string) => formatDayMonth(locale, new Date(iso));
const typeName = (locale: Locale, p: Purpose | null | undefined) =>
  p ? t(locale, `admin.fin.purpose.${p}` as MessageKey) : t(locale, "admin.ctl.all");

/** Where a rule applies, as a bare name (the table) or with its kind (sentences and the picker). */
function where(locale: Locale, r: GatewayRule, kind = false): string {
  if (r.operator_name)
    return kind ? `${t(locale, "admin.ctl.operator")} ${r.operator_name}` : r.operator_name;
  if (r.city_slug) {
    const city = (locale === "te" ? r.city_name_te : r.city_name) ?? r.city_slug;
    return kind ? `${t(locale, "admin.ctl.city")} ${city}` : city;
  }
  return t(locale, "admin.ctl.everywhere");
}

/** One rule's outcome as a sentence: "Online payment is stopped for X, Rent. Rule: …. Reason: …." */
function appliesText(
  locale: Locale,
  a: GatewayRuleApplies,
  i: GatewayRuleApplies["items"][number],
) {
  const vars = {
    op: a.operator_name,
    type: typeName(locale, i.purpose),
    where: i.rule ? where(locale, i.rule, true) : "",
    rtype: typeName(locale, i.rule?.purpose),
    reason: i.rule ? ruleReason(locale, i.rule.reason_code, i.rule.reason) : "",
  };
  if (!i.rule) return t(locale, "admin.ctl.resDefault", vars);
  return t(locale, i.online_allowed ? "admin.ctl.resAllowed" : "admin.ctl.resStopped", vars);
}

/**
 * Online payment controls (design 8, approved in PR 209): admin rules that allow or stop online payment by city,
 * owner and/or payment type. The most specific active rule wins; owners see the reason. Adding and ending a rule
 * need a reason and are audit-logged (the API does both).
 */
export async function Controls({
  locale,
  client,
  operators,
  check,
}: {
  locale: Locale;
  client: Client;
  operators: OperatorAccount[];
  check: { operator?: string; purpose?: string };
}) {
  const checkPurpose = PURPOSES.includes(check.purpose as Purpose)
    ? (check.purpose as Purpose)
    : undefined;
  const checkOp = operators.some((o) => o.operator_id === check.operator)
    ? check.operator
    : undefined;
  const [{ data: active }, { data: ended }, { data: cities }, applies] = await Promise.all([
    adminGatewayRules({ client, query: { state: "active", limit: 50 } }),
    adminGatewayRules({ client, query: { state: "ended", limit: 10 } }),
    listCities({ client }),
    checkOp
      ? gatewayRuleApplies({ client, query: { operator_id: checkOp, purpose: checkPurpose } })
      : Promise.resolve({ data: undefined }),
  ]);
  const rules = active?.items ?? [];
  const hasDefault = rules.some((r) => !r.city_slug && !r.operator_id && !r.purpose);

  const changes = [
    ...rules.map((r) => ({ r, at: r.created_at, ended: false })),
    ...(ended?.items ?? []).flatMap((r) => [
      { r, at: r.created_at, ended: false },
      { r, at: r.ended_at ?? r.created_at, ended: true },
    ]),
  ]
    .sort((a, b) => b.at.localeCompare(a.at))
    .slice(0, 6);

  return (
    <>
      <p className="text-small text-ink-muted">{t(locale, "admin.ctl.intro")}</p>
      <Card>
        <h3 className="font-semibold">{t(locale, "admin.ctl.active")}</h3>
        <RuleTable locale={locale} rules={rules} hasDefault={hasDefault} />
      </Card>
      <div className="grid items-start gap-3 xl:grid-cols-2">
        <Card>
          <h3 className="font-semibold">{t(locale, "admin.ctl.add")}</h3>
          <form action={addGatewayRuleAction} className="flex flex-col gap-3">
            <div className="grid gap-3 sm:grid-cols-2">
              <label className="flex flex-col gap-1">
                <span className="font-semibold">{t(locale, "admin.ctl.where")}</span>
                <select name="where" className={input} defaultValue="all">
                  <option value="all">{t(locale, "admin.ctl.everywhere")}</option>
                  {(cities ?? []).map((c) => (
                    <option key={c.slug} value={`city:${c.slug}`}>
                      {t(locale, "admin.ctl.city")} · {locale === "te" ? c.name_te : c.name}
                    </option>
                  ))}
                  {operators.map((o) => (
                    <option key={o.operator_id} value={`op:${o.operator_id}`}>
                      {t(locale, "admin.ctl.operator")} · {o.operator}
                    </option>
                  ))}
                </select>
              </label>
              <PurposeSelect locale={locale} name="purpose" />
            </div>
            <fieldset className="flex flex-col gap-1">
              <legend className="mb-1 font-semibold">{t(locale, "admin.ctl.online")}</legend>
              <div className="flex">
                {(["allow", "stop"] as const).map((v, i) => (
                  <label
                    key={v}
                    className={`flex h-11 min-w-28 cursor-pointer items-center justify-center border border-ink px-4 has-[:checked]:bg-ink has-[:checked]:font-semibold has-[:checked]:text-surface ${
                      i === 0 ? "rounded-l-chip" : "-ml-px rounded-r-chip"
                    }`}
                  >
                    <input
                      type="radio"
                      name="online"
                      value={v}
                      defaultChecked={v === "stop"}
                      className="sr-only"
                    />
                    {t(locale, v === "allow" ? "admin.ctl.allow" : "admin.ctl.stop")}
                  </label>
                ))}
              </div>
            </fieldset>
            <label className="flex flex-col gap-1">
              <span className="font-semibold">{t(locale, "admin.ctl.preset")}</span>
              <select name="reason_code" className={input} defaultValue={RULE_REASONS[0]}>
                {RULE_REASONS.map((c) => (
                  <option key={c} value={c}>
                    {t(locale, `ruleReason.${c}`)}
                  </option>
                ))}
                <option value="">{t(locale, "admin.ctl.presetOther")}</option>
              </select>
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-semibold">{t(locale, "admin.ctl.note")}</span>
              <textarea
                name="reason"
                minLength={5}
                maxLength={300}
                rows={3}
                className="rounded-control border border-line-input bg-surface p-3"
              />
            </label>
            <button type="submit" className={btn.primary}>
              {t(locale, "admin.ctl.save")}
            </button>
          </form>
        </Card>
        <div className="flex flex-col gap-3">
          <Card>
            <h3 className="font-semibold">{t(locale, "admin.ctl.check")}</h3>
            <form action="/finance" className="flex flex-col gap-3">
              <input type="hidden" name="view" value="controls" />
              <p className="text-small text-ink-muted">{t(locale, "admin.ctl.checkQ")}</p>
              <div className="grid gap-3 sm:grid-cols-2">
                <label className="flex flex-col gap-1">
                  <span className="font-semibold">{t(locale, "admin.ctl.operator")}</span>
                  <select name="operator" className={input} defaultValue={checkOp ?? ""} required>
                    <option value="" disabled>
                      {t(locale, "admin.ctl.pick")}
                    </option>
                    {operators.map((o) => (
                      <option key={o.operator_id} value={o.operator_id}>
                        {o.operator}
                      </option>
                    ))}
                  </select>
                </label>
                <PurposeSelect locale={locale} name="purpose" value={checkPurpose} />
              </div>
              <button type="submit" className={`${btn.secondary} self-start`}>
                {t(locale, "admin.ctl.checkGo")}
              </button>
            </form>
            {applies.data && (
              <ul className="flex flex-col gap-2" data-testid="what-applies">
                {applies.data.online_paused && (
                  <li className="rounded-control border border-danger bg-danger-bg p-3 text-danger">
                    {t(locale, "admin.ctl.paused")}
                  </li>
                )}
                {applies.data.items.map((i) => (
                  <li
                    key={`${i.purpose}-${i.city_slug}`}
                    className={`rounded-control border p-3 ${
                      i.online_allowed
                        ? "border-available bg-available-bg"
                        : "border-warn bg-warn-bg text-warn-text"
                    }`}
                  >
                    {applies.data!.items.some((x) => x.city_slug !== i.city_slug) && (
                      <b>{(locale === "te" ? i.city_name_te : i.city_name) ?? ""}: </b>
                    )}
                    {appliesText(locale, applies.data!, i)}
                  </li>
                ))}
              </ul>
            )}
          </Card>
          <Card>
            <h3 className="font-semibold">{t(locale, "admin.ctl.recent")}</h3>
            {changes.length === 0 && (
              <p className="text-ink-muted">{t(locale, "admin.ctl.noChanges")}</p>
            )}
            <ul className="flex flex-col gap-3">
              {changes.map(({ r, at, ended: isEnd }) => (
                <li key={`${r.id}-${isEnd}`}>
                  <p>
                    {t(
                      locale,
                      isEnd
                        ? "admin.ctl.hEnded"
                        : r.online_allowed
                          ? "admin.ctl.hAllowed"
                          : "admin.ctl.hStopped",
                      {
                        who:
                          (isEnd ? r.ended_by_name : r.created_by_name) ??
                          t(locale, "admin.op.anAdmin"),
                        where: where(locale, r, true),
                        type: typeName(locale, r.purpose),
                      },
                    )}
                  </p>
                  <p className="text-small text-ink-muted">
                    {day(locale, at)} ·{" "}
                    {isEnd ? r.end_reason : ruleReason(locale, r.reason_code, r.reason)}
                  </p>
                </li>
              ))}
            </ul>
          </Card>
        </div>
      </div>
    </>
  );
}

function PurposeSelect({ locale, name, value }: { locale: Locale; name: string; value?: string }) {
  return (
    <label className="flex flex-col gap-1">
      <span className="font-semibold">{t(locale, "admin.ctl.type")}</span>
      <select name={name} className={input} defaultValue={value ?? ""}>
        <option value="">{t(locale, "admin.ctl.all")}</option>
        {PURPOSES.map((p) => (
          <option key={p} value={p}>
            {typeName(locale, p)}
          </option>
        ))}
      </select>
    </label>
  );
}

function OnlinePill({ locale, allowed }: { locale: Locale; allowed: boolean }) {
  return (
    <StatusPill tone={allowed ? "available" : "issue"}>
      {t(locale, allowed ? "admin.ctl.allowed" : "admin.ctl.stopped")}
    </StatusPill>
  );
}

function EndRule({ locale, id }: { locale: Locale; id: string }) {
  return (
    <details>
      <summary className={`${btn.secondary} inline-flex cursor-pointer items-center`}>
        {t(locale, "admin.ctl.end")}
      </summary>
      <div className="pt-2">
        <ReasonForm
          action={endGatewayRuleAction.bind(null, id)}
          locale={locale}
          label="admin.ctl.endReason"
          button="admin.ctl.endGo"
        />
      </div>
    </details>
  );
}

function RuleTable({
  locale,
  rules,
  hasDefault,
}: {
  locale: Locale;
  rules: GatewayRule[];
  hasDefault: boolean;
}) {
  const rows = [...(hasDefault ? [] : [null]), ...rules.slice().sort((a, b) => rank(a) - rank(b))];
  return (
    <>
      <table className="hidden w-full xl:table">
        <thead>
          <tr className="border-b border-line text-left text-small text-ink-muted">
            <th className="p-2 font-semibold">{t(locale, "admin.ctl.where")}</th>
            <th className="p-2 font-semibold">{t(locale, "admin.ctl.type")}</th>
            <th className="p-2 font-semibold">{t(locale, "admin.ctl.onlineCol")}</th>
            <th className="p-2 font-semibold">{t(locale, "admin.ctl.reason")}</th>
            <th className="p-2 font-semibold">{t(locale, "admin.ctl.since")}</th>
            <th className="p-2" />
          </tr>
        </thead>
        <tbody>
          {rows.map((r) => (
            <tr key={r?.id ?? "default"} className="border-b border-line align-top">
              <td className="p-2 font-semibold">
                {r ? where(locale, r) : t(locale, "admin.ctl.everywhere")}
              </td>
              <td className="p-2">{typeName(locale, r?.purpose)}</td>
              <td className="p-2">
                <OnlinePill locale={locale} allowed={r?.online_allowed ?? true} />
              </td>
              <td className="p-2">
                {r ? ruleReason(locale, r.reason_code, r.reason) : t(locale, "admin.ctl.default")}
              </td>
              <td className="p-2 whitespace-nowrap">{r ? day(locale, r.created_at) : ""}</td>
              <td className="p-2">{r && <EndRule locale={locale} id={r.id} />}</td>
            </tr>
          ))}
        </tbody>
      </table>
      <ul className="flex flex-col xl:hidden">
        {rows.map((r) => (
          <li
            key={r?.id ?? "default"}
            className="flex flex-col gap-1 border-b border-line py-3 last:border-0"
          >
            <div className="flex flex-wrap items-center justify-between gap-2">
              <b>
                {r ? where(locale, r) : t(locale, "admin.ctl.everywhere")} ·{" "}
                {typeName(locale, r?.purpose)}
              </b>
              <OnlinePill locale={locale} allowed={r?.online_allowed ?? true} />
            </div>
            <p>
              {r ? ruleReason(locale, r.reason_code, r.reason) : t(locale, "admin.ctl.default")}
            </p>
            {r && (
              <p className="text-small text-ink-muted">
                {t(locale, "admin.ctl.since")} {day(locale, r.created_at)}
              </p>
            )}
            {r && <EndRule locale={locale} id={r.id} />}
          </li>
        ))}
      </ul>
    </>
  );
}

/** Most general first, as the table reads: everything, type, city, city + type, owner, owner + type. */
function rank(r: GatewayRule): number {
  const base = r.operator_id ? 4 : r.city_slug ? 2 : 0;
  return base + (r.purpose ? 1 : 0);
}
