import {
  adminLocalities,
  listBillingPlans,
  listCities,
  listPricingOwners,
  listPropertyTypes,
  type PricingOwner,
  type PricingRule,
} from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";
import type { ReactNode } from "react";
import { saveRuleAction } from "@/app/pricing/actions";
import { BANDS, bandText } from "@/components/pricing";
import { btn, input } from "@/components/ui";
import type { adminPage } from "@/lib/admin";
import { DateField } from "@/components/DateField";

type Client = Awaited<ReturnType<typeof adminPage>>["client"];

/** Every owner's business name (pages of 100; a few hundred owners at launch). */
async function allOwners(client: Client): Promise<PricingOwner[]> {
  const out: PricingOwner[] = [];
  let cursor: string | undefined;
  for (let i = 0; i < 20; i++) {
    const { data } = await listPricingOwners({ client, query: { cursor, limit: 100 } });
    out.push(...(data?.items ?? []));
    if (!data?.next_cursor) break;
    cursor = data.next_cursor;
  }
  return out;
}

function Group({ legend, children }: { legend: string; children: ReactNode }) {
  return (
    <fieldset className="flex flex-col gap-2">
      <legend className="mb-1 font-semibold">{legend}</legend>
      <div className="flex flex-wrap gap-x-4 gap-y-1">{children}</div>
    </fieldset>
  );
}

function Check({
  name,
  value,
  checked,
  children,
}: {
  name: string;
  value: string;
  checked: boolean;
  children: ReactNode;
}) {
  return (
    <label className="flex min-h-11 items-center gap-2">
      <input
        type="checkbox"
        name={name}
        value={value}
        defaultChecked={checked}
        className="size-5"
      />
      {children}
    </label>
  );
}

function Field({ label, help, children }: { label: string; help?: string; children: ReactNode }) {
  return (
    <label className="flex min-w-0 flex-col gap-1 text-small">
      {label}
      {children}
      {help && <span className="text-ink-muted">{help}</span>}
    </label>
  );
}

/**
 * A pricing rule: who, plans, effect, when, limits (docs/adr/0031). Drafts are edited here; an active or
 * ended rule is shown read-only (the database only lets an active rule be ended).
 */
export async function RuleForm({
  locale,
  client,
  rule,
  editable,
}: {
  locale: Locale;
  client: Client;
  rule: PricingRule | null;
  editable: boolean;
}) {
  const [{ data: plans }, { data: cities }, { data: types }, owners] = await Promise.all([
    listBillingPlans({ client }),
    listCities({ client }),
    listPropertyTypes({ client }),
    allOwners(client),
  ]);
  const localities = await Promise.all(
    (cities ?? []).map(async (c) => ({
      city: c,
      items: (await adminLocalities({ client, query: { city: c.slug } })).data ?? [],
    })),
  );
  const states = [...new Set((cities ?? []).map((c) => c.state))].sort();
  const has = (list: readonly string[] | undefined, v: string) => !!list?.includes(v);
  const r = rule;
  const value =
    r?.value == null ? "" : r.effect === "percent_off" ? String(r.value) : String(r.value / 100);
  const selectedOwners = owners.filter((o) => has(r?.operator_ids, o.operator_id));

  return (
    <form action={saveRuleAction.bind(null, r?.id ?? null)} className="flex flex-col gap-5">
      <fieldset disabled={!editable} className="flex flex-col gap-5">
        <Field label={t(locale, "admin.pr.name")}>
          <input
            name="name"
            required
            minLength={3}
            maxLength={80}
            defaultValue={r?.name ?? ""}
            className={input}
          />
        </Field>

        <section className="flex flex-col gap-3">
          <h2 className="type-h3">{t(locale, "admin.pr.who")}</h2>
          <p className="text-small text-ink-muted">{t(locale, "admin.pr.whoHelp")}</p>
          <Group legend={t(locale, "admin.pr.states")}>
            {states.map((s) => (
              <Check key={s} name="states" value={s} checked={has(r?.states, s)}>
                {s}
              </Check>
            ))}
          </Group>
          <Group legend={t(locale, "admin.pr.cities")}>
            {(cities ?? []).map((c) => (
              <Check
                key={c.slug}
                name="city_slugs"
                value={c.slug}
                checked={has(r?.city_slugs, c.slug)}
              >
                {locale === "te" ? c.name_te : c.name}
              </Check>
            ))}
          </Group>
          {localities.map(({ city, items }) =>
            items.length ? (
              <details
                key={city.slug}
                open={items.some((l) => has(r?.locality_ids, l.id))}
                className="rounded-card border border-line p-3"
              >
                <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
                  {t(locale, "admin.pr.localitiesIn", {
                    city: locale === "te" ? city.name_te : city.name,
                  })}
                </summary>
                <div className="flex flex-wrap gap-x-4 gap-y-1">
                  {items.map((l) => (
                    <Check
                      key={l.id}
                      name="locality_ids"
                      value={l.id}
                      checked={has(r?.locality_ids, l.id)}
                    >
                      {locale === "te" && l.name_te ? l.name_te : l.name}
                    </Check>
                  ))}
                </div>
              </details>
            ) : null,
          )}
          <Group legend={t(locale, "admin.pr.bands")}>
            {BANDS.map((b) => (
              <Check key={b} name="bands" value={b} checked={has(r?.bands, b)}>
                {bandText(locale, b)}
              </Check>
            ))}
          </Group>
          <Group legend={t(locale, "admin.pr.types")}>
            {(types ?? []).map((p) => (
              <Check
                key={p.key}
                name="property_types"
                value={p.key}
                checked={has(r?.property_types, p.key)}
              >
                {locale === "te" ? p.label_te : p.label_en}
              </Check>
            ))}
          </Group>
          <details open={selectedOwners.length > 0} className="rounded-card border border-line p-3">
            <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
              {t(locale, "admin.pr.specificOwners")}
              {selectedOwners.length > 0 && ` · ${selectedOwners.map((o) => o.name).join(", ")}`}
            </summary>
            <div className="flex flex-wrap gap-x-4 gap-y-1">
              {owners.map((o) => (
                <Check
                  key={o.operator_id}
                  name="operator_ids"
                  value={o.operator_id}
                  checked={has(r?.operator_ids, o.operator_id)}
                >
                  {o.name}
                </Check>
              ))}
            </div>
          </details>
        </section>

        <Group legend={t(locale, "admin.pr.plansFor")}>
          {(plans ?? [])
            .filter((p) => p.key !== "free")
            .map((p) => (
              <Check
                key={p.key}
                name="plan_keys"
                value={p.key}
                checked={r ? has(r.plan_keys, p.key) : true}
              >
                {locale === "te" ? p.name_te : p.name_en}
              </Check>
            ))}
        </Group>

        <section className="flex flex-col gap-3">
          <h2 className="type-h3">{t(locale, "admin.pr.effect")}</h2>
          <div className="flex flex-wrap items-end gap-3">
            <Field label={t(locale, "admin.pr.effect")}>
              <select name="effect" defaultValue={r?.effect ?? "set_price"} className={input}>
                <option value="set_price">{t(locale, "admin.pr.effectSet")}</option>
                <option value="percent_off">{t(locale, "admin.pr.effectPercent")}</option>
                <option value="amount_off">{t(locale, "admin.pr.effectAmount")}</option>
                <option value="free">{t(locale, "admin.pr.effectNoCharge")}</option>
              </select>
            </Field>
            <Field label={t(locale, "admin.pr.value")} help={t(locale, "admin.pr.valueHelp")}>
              <input
                name="value"
                type="number"
                min={0}
                step={1}
                defaultValue={value}
                className={`${input} w-40`}
              />
            </Field>
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="type-h3">{t(locale, "admin.pr.when")}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
            <Field label={t(locale, "admin.pr.startsOn")}>
              <DateField
                locale={locale}
                name="starts_on"
                defaultValue={r?.starts_on ?? ""}
                className={input}
              />
            </Field>
            <Field label={t(locale, "admin.pr.endsOn")}>
              <DateField
                locale={locale}
                name="ends_on"
                defaultValue={r?.ends_on ?? ""}
                className={input}
              />
            </Field>
            <Field label={t(locale, "admin.pr.firstDays")}>
              <input
                name="first_days"
                type="number"
                min={1}
                max={730}
                defaultValue={r?.first_days ?? ""}
                className={input}
              />
            </Field>
            <Field label={t(locale, "admin.pr.firstMonths")}>
              <input
                name="first_months"
                type="number"
                min={1}
                max={24}
                defaultValue={r?.first_months ?? ""}
                className={input}
              />
            </Field>
          </div>
        </section>

        <section className="flex flex-col gap-3">
          <h2 className="type-h3">{t(locale, "admin.pr.limits")}</h2>
          <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-3">
            <Field label={t(locale, "admin.pr.maxOwners")}>
              <input
                name="max_owners"
                type="number"
                min={1}
                defaultValue={r?.max_owners ?? ""}
                className={input}
              />
            </Field>
            <Field label={t(locale, "admin.pr.promoCode")}>
              <input
                name="promo_code"
                pattern="[A-Za-z0-9]{4,20}"
                defaultValue={r?.promo_code ?? ""}
                className={`${input} uppercase`}
              />
            </Field>
            <Field label={t(locale, "admin.pr.priority")}>
              <input
                name="priority"
                type="number"
                min={-100}
                max={100}
                defaultValue={r?.priority ?? 0}
                className={input}
              />
            </Field>
          </div>
          <label className="flex min-h-11 items-center gap-2">
            <input
              name="stackable"
              type="checkbox"
              defaultChecked={!!r?.stackable}
              className="size-5"
            />
            {t(locale, "admin.pr.stackable")}
          </label>
          <Field label={t(locale, "admin.pr.note")}>
            <textarea
              name="note"
              maxLength={500}
              rows={3}
              defaultValue={r?.note ?? ""}
              className="min-w-0 rounded-control border border-line-input bg-surface p-3"
            />
          </Field>
        </section>
        {editable && (
          <button type="submit" className={`${btn.primary} self-start`}>
            {t(locale, "admin.pr.saveDraft")}
          </button>
        )}
      </fieldset>
    </form>
  );
}
