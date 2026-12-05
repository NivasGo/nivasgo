import type { PricingRule } from "@nivasgo/api-client";
import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { Tabs } from "@/components/ui";

/** Owner pricing (docs/adr/0031): one tab bar across Plans, Size categories, Rules and Price check. */
export function PricingTabs({ locale, current }: { locale: Locale; current: string }) {
  return (
    <Tabs
      locale={locale}
      label={t(locale, "admin.nav.pricing")}
      current={current}
      tabs={[
        { key: "plans", href: "/pricing", text: "admin.pr.plans" },
        { key: "categories", href: "/pricing?view=categories", text: "admin.pr.categories" },
        { key: "rules", href: "/pricing/rules", text: "admin.pr.rules" },
        { key: "check", href: "/pricing/check", text: "admin.pr.check" },
      ]}
    />
  );
}

/** Money with paise when there are any (GST makes ₹234.82); whole rupees otherwise. */
export function money(paise: number): string {
  if (paise % 100 === 0) return formatPaise(paise);
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: 2,
  }).format(paise / 100);
}

/** "2 Dec 2026" for an ISO date (YYYY-MM-DD), read as an IST calendar day. */
export function day(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    day: "numeric",
    month: "short",
    year: "numeric",
    timeZone: "Asia/Kolkata",
  }).format(new Date(`${iso.slice(0, 10)}T12:00:00+05:30`));
}

export const BANDS = ["small", "medium", "large"] as const;
export const bandText = (locale: Locale, band: string) =>
  t(locale, `admin.pr.band.${band}` as MessageKey);
export const cycleText = (locale: Locale, cycle: string) =>
  t(locale, `admin.pr.cycle.${cycle}` as MessageKey);

export function effectText(locale: Locale, r: Pick<PricingRule, "effect" | "value">): string {
  switch (r.effect) {
    case "percent_off":
      return t(locale, "admin.pr.effect.percent_off", { n: r.value ?? 0 });
    case "free":
      return t(locale, "admin.pr.effect.free");
    default:
      return t(locale, `admin.pr.effect.${r.effect}`, { amount: money(r.value ?? 0) });
  }
}

/** Who, when and limits in one line each (empty groups mean everyone). */
export function ruleLines(
  locale: Locale,
  r: PricingRule,
  names: { cities: Record<string, string>; plans: Record<string, string> },
): string[] {
  const who = [
    ...r.states,
    ...r.city_slugs.map((c) => names.cities[c] ?? c),
    ...(r.locality_ids.length
      ? [t(locale, "admin.pr.nLocalities", { n: r.locality_ids.length })]
      : []),
    ...r.bands.map((b) => bandText(locale, b)),
    ...r.property_types.map((p) => t(locale, `kinds.${p}` as MessageKey)),
    ...(r.operator_ids.length ? [t(locale, "admin.pr.nOwners", { n: r.operator_ids.length })] : []),
  ];
  const lines = [
    who.length ? who.join(" · ") : t(locale, "admin.pr.everyone"),
    t(locale, "admin.pr.plansLine", {
      plans: r.plan_keys.map((k) => names.plans[k] ?? k).join(", "),
    }),
  ];
  const when =
    r.starts_on && r.ends_on
      ? t(locale, "admin.pr.dates", { from: day(r.starts_on), to: day(r.ends_on) })
      : r.starts_on
        ? t(locale, "admin.pr.fromDate", { from: day(r.starts_on) })
        : r.ends_on
          ? t(locale, "admin.pr.untilDate", { to: day(r.ends_on) })
          : null;
  const limits = [
    when,
    r.first_days ? t(locale, "admin.pr.firstDaysLine", { n: r.first_days }) : null,
    r.first_months ? t(locale, "admin.pr.firstMonthsLine", { n: r.first_months }) : null,
    r.max_owners
      ? t(locale, "admin.pr.limitLine", { n: r.max_owners, used: r.owners_counted })
      : null,
    r.promo_code ? t(locale, "admin.pr.promoLine", { code: r.promo_code }) : null,
    r.stackable ? t(locale, "admin.pr.stackableTag") : null,
    r.priority ? t(locale, "admin.pr.priorityLine", { n: r.priority }) : null,
  ].filter((x): x is string => !!x);
  if (limits.length) lines.push(limits.join(" · "));
  return lines;
}

/** Green is only for availability (docs/design), so an active rule is neutral; a draft waits (amber). */
export const statusTone = (s: PricingRule["status"]) => (s === "draft" ? "pending" : "neutral");
