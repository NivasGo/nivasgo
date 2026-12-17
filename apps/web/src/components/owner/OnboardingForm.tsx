"use client";

import { apiLanguage, errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { onboardAction } from "@/app/owner/actions";
import {
  PropertyFields,
  emptyProperty,
  type CityOption,
  type PropertyValues,
} from "@/components/owner/PropertyFields";
import { btn, input } from "@/components/owner/ui";

export type { CityOption } from "@/components/owner/PropertyFields";

/** Owner sign-up: business, first PG and locality. The PG starts unlisted (docs/design/screens/owner/Onboarding.dc.html). */
export function OnboardingForm({
  locale,
  cities,
  defaultName,
  defaultBusiness = "",
  defaultEmail = "",
}: {
  locale: Locale;
  cities: CityOption[];
  defaultName: string;
  /** "Property name or legal name" from the owner sign-up form (docs/adr/0036 §4). */
  defaultBusiness?: string;
  /** The account's email (its login): the business's email starts as the same. */
  defaultEmail?: string;
}) {
  const tr = (k: MessageKey) => t(locale, k);
  const [f, setF] = useState({
    business_name: defaultBusiness,
    your_name: defaultName,
    email: defaultEmail,
    terms: false,
  });
  const [prop, setProp] = useState<PropertyValues>(() => emptyProperty(cities));
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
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
            language: apiLanguage(locale),
            accept_owner_terms: f.terms,
            property: { ...prop, name: prop.name.trim(), address: prop.address.trim() },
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
      <h2 className="type-h3">{tr("ob.yourPg")}</h2>
      <PropertyFields locale={locale} cities={cities} value={prop} onChange={setProp} />
      <label className="flex min-h-11 items-start gap-2">
        <input
          type="checkbox"
          required
          className="mt-1 size-5 accent-ink"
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
