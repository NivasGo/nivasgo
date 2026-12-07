"use client";

import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { input } from "@/components/owner/ui";
import { KINDS, type Kind } from "@/lib/kinds";

export type CityOption = {
  slug: string;
  name: string;
  localities: { slug: string; name: string }[];
};

export type PropertyValues = {
  name: string;
  gender_policy: "boys" | "girls" | "coed";
  kind: Kind;
  address: string;
  city_slug: string;
  locality_slug: string;
  food_included: boolean;
};

export function emptyProperty(cities: CityOption[]): PropertyValues {
  return {
    name: "",
    gender_policy: "girls",
    kind: "pg",
    address: "",
    city_slug: cities[0]?.slug ?? "",
    locality_slug: cities[0]?.localities[0]?.slug ?? "",
    food_included: true,
  };
}

/** A property's name, who it's for, type, city, locality, address and food: onboarding and Add property. */
export function PropertyFields({
  locale,
  cities,
  value: f,
  onChange,
}: {
  locale: Locale;
  cities: CityOption[];
  value: PropertyValues;
  onChange: (v: PropertyValues) => void;
}) {
  const tr = (k: MessageKey) => t(locale, k);
  const city = cities.find((c) => c.slug === f.city_slug);
  const lbl = "flex flex-col gap-1";
  return (
    <>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={`${lbl} sm:col-span-2`}>
          <span className="font-medium">{tr("oc.le.name")}</span>
          <input
            required
            minLength={3}
            maxLength={80}
            value={f.name}
            onChange={(e) => onChange({ ...f, name: e.target.value })}
            className={input}
          />
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("fact.for")}</span>
          <select
            value={f.gender_policy}
            onChange={(e) =>
              onChange({ ...f, gender_policy: e.target.value as PropertyValues["gender_policy"] })
            }
            className={input}
          >
            {(["girls", "boys", "coed"] as const).map((g) => (
              <option key={g} value={g}>
                {tr(`gender.${g}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("fact.type")}</span>
          <select
            value={f.kind}
            onChange={(e) => onChange({ ...f, kind: e.target.value as Kind })}
            className={input}
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {tr(`kind.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("ob.city")}</span>
          <select
            value={f.city_slug}
            onChange={(e) => {
              const c = cities.find((x) => x.slug === e.target.value);
              onChange({
                ...f,
                city_slug: e.target.value,
                locality_slug: c?.localities[0]?.slug ?? "",
              });
            }}
            className={input}
          >
            {cities.map((c) => (
              <option key={c.slug} value={c.slug}>
                {c.name}
              </option>
            ))}
          </select>
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("oc.le.locality")}</span>
          <select
            value={f.locality_slug}
            onChange={(e) => onChange({ ...f, locality_slug: e.target.value })}
            className={input}
          >
            {(city?.localities ?? []).map((l) => (
              <option key={l.slug} value={l.slug}>
                {l.name}
              </option>
            ))}
          </select>
        </label>
        <label className={`${lbl} sm:col-span-2`}>
          <span className="font-medium">{tr("oc.le.address")}</span>
          <input
            required
            minLength={5}
            maxLength={300}
            autoComplete="street-address"
            value={f.address}
            onChange={(e) => onChange({ ...f, address: e.target.value })}
            className={input}
          />
        </label>
      </div>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          className="size-5 accent-ink"
          checked={f.food_included}
          onChange={(e) => onChange({ ...f, food_included: e.target.checked })}
        />
        {tr("oc.le.foodIncluded")}
      </label>
    </>
  );
}
