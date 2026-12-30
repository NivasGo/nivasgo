"use client";

import { istToday, moveInPeriodPicks, moveInQuickPicks, type Locale } from "@nivasgo/i18n";
import type { ComponentProps } from "react";
import { DateField } from "@/components/DateField";

type Props = Omit<ComponentProps<typeof DateField>, "onChange" | "value" | "min" | "quickPicks"> & {
  value: string;
  onChange: (iso: string) => void;
  locale: Locale;
  /** Earliest day, default today (India). */
  min?: string;
  /** Search: the quick picks are periods ("this-week"), not days. A request needs a real day, so leave it off there. */
  periods?: boolean;
};

/**
 * A move-in date: our calendar from today (DateField) with This week, Next week and This month as quick picks inside
 * it. The field reads "Wed, 30 Dec", a period ("This week", with `periods`) or the placeholder ("Any time"). Values
 * are ISO days or, with `periods`, a period name.
 */
export function MoveInPicker({ locale, value, onChange, min, max, periods, ...field }: Props) {
  const from = min ?? istToday();
  return (
    <DateField
      {...field}
      locale={locale}
      value={value}
      onChange={onChange}
      min={from}
      max={max}
      quickPicks={periods ? moveInPeriodPicks : moveInQuickPicks(istToday())}
    />
  );
}
