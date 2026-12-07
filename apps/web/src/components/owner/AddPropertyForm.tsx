"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { addPropertyAction } from "@/app/owner/actions";
import { PlanLimitRefusal, planLimitKey } from "@/components/owner/PlanLimit";
import {
  PropertyFields,
  emptyProperty,
  type CityOption,
  type PropertyValues,
} from "@/components/owner/PropertyFields";
import { btn } from "@/components/owner/ui";

/** Add property (owner console): the onboarding form's property fields; on success the action opens Rooms & rent. */
export function AddPropertyForm({
  locale,
  cities,
  operatorId,
}: {
  locale: Locale;
  cities: CityOption[];
  operatorId: string;
}) {
  const [prop, setProp] = useState<PropertyValues>(() => emptyProperty(cities));
  const [error, setError] = useState<{ code: string; counts?: Record<string, number> } | null>(
    null,
  );
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () => {
          setError(null);
          const r = await addPropertyAction(operatorId, {
            ...prop,
            name: prop.name.trim(),
            address: prop.address.trim(),
          });
          if (!r.ok) setError({ code: r.code, counts: r.counts });
        });
      }}
    >
      <PropertyFields locale={locale} cities={cities} value={prop} onChange={setProp} />
      {error &&
        (planLimitKey(error.code) ? (
          <PlanLimitRefusal locale={locale} code={error.code} counts={error.counts} isOwner />
        ) : (
          <p role="alert" className="text-danger">
            {errorMessage(locale, error.code)}
          </p>
        ))}
      <button type="submit" disabled={pending} className={`${btn.primary} self-start`}>
        {t(locale, "oc.addProperty.submit")}
      </button>
    </form>
  );
}
