"use client";

import { formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useState } from "react";
import { SearchBox } from "@/components/SearchBox";

const AUDIENCES = ["girls", "boys", "coed"] as const;
const BUDGETS: { min?: number; max?: number }[] = [
  { max: 6000 },
  { min: 6000, max: 9000 },
  { min: 9000, max: 12000 },
  { min: 12000 },
];

/** Home search card: who it's for (tabs), place (search box with suggestions), budget. */
export function HomeSearch({ city, locale }: { city: string; locale: Locale }) {
  const [audience, setAudience] = useState<(typeof AUDIENCES)[number]>("girls");
  const [budget, setBudget] = useState(-1);
  const b = BUDGETS[budget];
  const rupees = (r: number) => formatPaise(r * 100);
  const budgetLabel = (x: { min?: number; max?: number }) =>
    x.min && x.max
      ? t(locale, "budget.range", { min: rupees(x.min), max: rupees(x.max) })
      : x.max
        ? t(locale, "budget.under", { max: rupees(x.max) })
        : t(locale, "budget.over", { min: rupees(x.min ?? 0) });

  return (
    <div className="max-w-[900px] rounded-card border border-line-input bg-ground shadow-[0_2px_10px_rgba(27,31,36,0.06)]">
      <div
        role="radiogroup"
        aria-label={t(locale, "home.lookingFor")}
        className="flex gap-1 border-b border-line px-2 pt-2"
      >
        {AUDIENCES.map((a) => (
          <button
            key={a}
            type="button"
            role="radio"
            aria-checked={audience === a}
            onClick={() => setAudience(a)}
            className={`h-11 border-b-2 px-4 ${
              audience === a
                ? "border-teal-700 font-semibold text-teal-700"
                : "border-transparent text-ink-700"
            }`}
          >
            {t(locale, `audience.${a}`)}
          </button>
        ))}
      </div>
      <div className="flex flex-col gap-2 p-2 md:flex-row md:items-start">
        <label className="flex h-11 items-center border-line md:order-2 md:border-l">
          <span className="sr-only">{t(locale, "budget.label")}</span>
          <select
            value={budget}
            onChange={(e) => setBudget(Number(e.target.value))}
            className="h-11 w-full bg-ground px-3 text-ink-900 md:w-auto"
          >
            <option value={-1}>{t(locale, "budget.any")}</option>
            {BUDGETS.map((x, i) => (
              <option key={i} value={i}>
                {budgetLabel(x)}
              </option>
            ))}
          </select>
        </label>
        <div className="md:order-1 md:flex-1">
          <SearchBox
            city={city}
            locale={locale}
            extra={{
              gender: audience,
              rent_min: b?.min !== undefined ? String(b.min) : undefined,
              rent_max: b?.max !== undefined ? String(b.max) : undefined,
            }}
          />
        </div>
      </div>
    </div>
  );
}
