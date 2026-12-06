"use server";

import {
  activatePricingRule,
  createPricingRule,
  endPricingRule,
  problemCode,
  setOwnerBand,
  updateBillingBands,
  updateBillingPlan,
  updatePlanIncludes,
  updatePricingRule,
  type PlanIncludesIn,
  type RuleIn,
} from "@nivasgo/api-client";
import { ADMIN_SESSION, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";

/**
 * Owner pricing actions (docs/adr/0031). The API checks pricing.manage (platform admins only) and writes
 * the audit row; a failure comes back as `?error=<code>`.
 */
const client = () => sessionClient(ADMIN_SESSION);

function back(path: string, error: unknown): never {
  redirect(`${path}${path.includes("?") ? "&" : "?"}error=${problemCode(error)}`);
}

const str = (f: FormData, name: string) => String(f.get(name) ?? "").trim();
const rupeesToPaise = (v: string) => Math.round(Number(v || "0") * 100);
const intOrNull = (v: string) => (v === "" ? null : Math.trunc(Number(v)));

export async function updatePlanAction(key: string, f: FormData): Promise<void> {
  const { error } = await updateBillingPlan({
    client: await client(),
    path: { plan_key: key },
    body: {
      monthly_paise: rupeesToPaise(str(f, "monthly")),
      annual_paise: rupeesToPaise(str(f, "annual")),
      active: f.get("active") === "on",
    },
  });
  if (error) back("/pricing", error);
  revalidatePath("/pricing");
}

export async function updatePlanIncludesAction(key: string, f: FormData): Promise<void> {
  const { error } = await updatePlanIncludes({
    client: await client(),
    path: { plan_key: key },
    body: {
      features: f.getAll("features").map(String) as PlanIncludesIn["features"],
      max_properties: intOrNull(str(f, "max_properties")),
      max_beds: intOrNull(str(f, "max_beds")),
      max_team: intOrNull(str(f, "max_team")),
    },
  });
  if (error) back("/pricing", error);
  revalidatePath("/pricing");
}

export async function updateBandsAction(f: FormData): Promise<void> {
  const { error } = await updateBillingBands({
    client: await client(),
    body: {
      small_max: Math.trunc(Number(str(f, "small_max"))),
      medium_max: Math.trunc(Number(str(f, "medium_max"))),
    },
  });
  if (error) back("/pricing?view=categories", error);
  revalidatePath("/pricing");
}

export async function setOwnerBandAction(operatorId: string, f: FormData): Promise<void> {
  const band = str(f, "band");
  const { error } = await setOwnerBand({
    client: await client(),
    path: { operator_id: operatorId },
    body: {
      band: band === "small" || band === "medium" || band === "large" ? band : null,
      reason: str(f, "reason") || null,
    },
  });
  if (error) back("/pricing?view=categories", error);
  revalidatePath("/pricing");
}

function ruleBody(f: FormData): RuleIn {
  const all = (name: string) => f.getAll(name).map(String).filter(Boolean);
  const effect = str(f, "effect") as RuleIn["effect"];
  const raw = str(f, "value");
  // ₹ for a price or ₹ off (stored in paise); a whole number for % off; nothing for no charge.
  const value =
    effect === "free" || raw === ""
      ? null
      : effect === "percent_off"
        ? Math.trunc(Number(raw))
        : rupeesToPaise(raw);
  return {
    name: str(f, "name"),
    states: all("states"),
    city_slugs: all("city_slugs"),
    locality_ids: all("locality_ids"),
    bands: all("bands") as RuleIn["bands"],
    property_types: all("property_types"),
    operator_ids: all("operator_ids"),
    plan_keys: all("plan_keys"),
    effect,
    value,
    starts_on: str(f, "starts_on") || null,
    ends_on: str(f, "ends_on") || null,
    first_days: intOrNull(str(f, "first_days")),
    first_months: intOrNull(str(f, "first_months")),
    max_owners: intOrNull(str(f, "max_owners")),
    promo_code: str(f, "promo_code").toUpperCase() || null,
    stackable: f.get("stackable") === "on",
    priority: intOrNull(str(f, "priority")) ?? 0,
    note: str(f, "note") || null,
  };
}

export async function saveRuleAction(ruleId: string | null, f: FormData): Promise<void> {
  const c = await client();
  const body = ruleBody(f);
  const r = ruleId
    ? await updatePricingRule({ client: c, path: { rule_id: ruleId }, body })
    : await createPricingRule({ client: c, body });
  if (r.error || !r.data) back(ruleId ? `/pricing/rules/${ruleId}` : "/pricing/rules/new", r.error);
  revalidatePath("/pricing/rules");
  redirect(`/pricing/rules/${r.data.id}`);
}

export async function activateRuleAction(ruleId: string): Promise<void> {
  const { error } = await activatePricingRule({
    client: await client(),
    path: { rule_id: ruleId },
  });
  if (error) back(`/pricing/rules/${ruleId}`, error);
  revalidatePath("/pricing/rules");
}

export async function endRuleAction(ruleId: string): Promise<void> {
  const { error } = await endPricingRule({ client: await client(), path: { rule_id: ruleId } });
  if (error) back(`/pricing/rules/${ruleId}`, error);
  revalidatePath("/pricing/rules");
}
