"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { onboardAction } from "@/app/owner/actions";
import { btn, input } from "@/components/owner/ui";

export type CityOption = {
  slug: string;
  name: string;
  localities: { slug: string; name: string }[];
};

/** Owner sign-up: business, first PG and locality. The PG starts unlisted (docs/design/screens/owner/Onboarding.dc.html). */
export function OnboardingForm({
  locale,
  cities,
  defaultName,
}: {
  locale: Locale;
  cities: CityOption[];
  defaultName: string;
}) {
  const tr = (k: MessageKey) => t(locale, k);
  const [f, setF] = useState({
    business_name: "",
    your_name: defaultName,
    email: "",
    name: "",
    gender_policy: "girls" as "boys" | "girls" | "coed",
    kind: "pg" as "pg" | "hostel" | "coliving",
    address: "",
    city_slug: cities[0]?.slug ?? "",
    locality_slug: cities[0]?.localities[0]?.slug ?? "",
    food_included: true,
    terms: false,
  });
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const city = cities.find((c) => c.slug === f.city_slug);
  const lbl = "flex flex-col gap-1";
  const emailOk = !f.email || /^[^\s@]+@[^\s@]+\.[^\s@]+$/.test(f.email);

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!f.terms || !emailOk) return;
        start(async () => {
          setError(null);
          const r = await onboardAction({
            business_name: f.business_name.trim(),
            your_name: f.your_name.trim(),
            email: f.email.trim() || null,
            language: locale,
            accept_owner_terms: f.terms,
            property: {
              name: f.name.trim(),
              gender_policy: f.gender_policy,
              kind: f.kind,
              address: f.address.trim(),
              city_slug: f.city_slug,
              locality_slug: f.locality_slug,
              food_included: f.food_included,
            },
          });
          if (!r.ok) setError(errorMessage(locale, r.code));
        });
      }}
    >
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={lbl}>
          <span className="font-medium">{tr("ob.yourName")}</span>
          <input
            required
            minLength={2}
            maxLength={80}
            autoComplete="name"
            value={f.your_name}
            onChange={(e) => setF({ ...f, your_name: e.target.value })}
            className={input}
          />
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("ob.business")}</span>
          <input
            required
            minLength={2}
            maxLength={120}
            autoComplete="organization"
            value={f.business_name}
            onChange={(e) => setF({ ...f, business_name: e.target.value })}
            className={input}
          />
        </label>
        <label className={`${lbl} sm:col-span-2`}>
          <span className="font-medium">{tr("ob.email")}</span>
          <input
            type="email"
            maxLength={200}
            autoComplete="email"
            value={f.email}
            onChange={(e) => setF({ ...f, email: e.target.value })}
            className={input}
            aria-invalid={!emailOk}
          />
        </label>
      </div>
      <h2 className="text-section font-bold">{tr("ob.yourPg")}</h2>
      <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        <label className={`${lbl} sm:col-span-2`}>
          <span className="font-medium">{tr("oc.le.name")}</span>
          <input
            required
            minLength={3}
            maxLength={80}
            value={f.name}
            onChange={(e) => setF({ ...f, name: e.target.value })}
            className={input}
          />
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("fact.for")}</span>
          <select
            value={f.gender_policy}
            onChange={(e) =>
              setF({ ...f, gender_policy: e.target.value as typeof f.gender_policy })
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
            onChange={(e) => setF({ ...f, kind: e.target.value as typeof f.kind })}
            className={input}
          >
            {(["pg", "hostel", "coliving"] as const).map((k) => (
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
              setF({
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
            onChange={(e) => setF({ ...f, locality_slug: e.target.value })}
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
            onChange={(e) => setF({ ...f, address: e.target.value })}
            className={input}
          />
        </label>
      </div>
      <label className="flex min-h-11 items-center gap-2">
        <input
          type="checkbox"
          className="size-5 accent-teal-700"
          checked={f.food_included}
          onChange={(e) => setF({ ...f, food_included: e.target.checked })}
        />
        {tr("oc.le.foodIncluded")}
      </label>
      <label className="flex min-h-11 items-start gap-2">
        <input
          type="checkbox"
          required
          className="mt-1 size-5 accent-teal-700"
          checked={f.terms}
          onChange={(e) => setF({ ...f, terms: e.target.checked })}
        />
        <span>{tr("ob.terms")}</span>
      </label>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={pending || !f.terms || !emailOk}
        className={`${btn.primary} self-start`}
      >
        {tr("ob.submit")}
      </button>
    </form>
  );
}
