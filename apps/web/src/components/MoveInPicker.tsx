"use client";

import { istToday, moveInQuickPicks, t, type Locale } from "@nivasgo/i18n";
import { useRef, type ComponentProps } from "react";
import { DateField } from "@/components/DateField";

type Props = Omit<ComponentProps<typeof DateField>, "onChange" | "value" | "min"> & {
  value: string;
  onChange: (iso: string) => void;
  locale: Locale;
  /** Earliest day, default today (India). */
  min?: string;
  /**
   * From the lg breakpoint, show the quick picks as a panel under the field while it has focus instead of a row
   * below it (the home search card, where a row of chips would push the trust strip below a 768px fold).
   */
  floatingPicks?: boolean;
};

/**
 * A move-in date as the web's DateField (typed DD/MM/YYYY) plus a real calendar from today (the browser's own date
 * picker, opened by the calendar button) and quick picks: This week, Next week, This month. Values are ISO days.
 */
export function MoveInPicker({
  locale,
  value,
  onChange,
  min,
  max,
  floatingPicks = false,
  ...field
}: Props) {
  const native = useRef<HTMLInputElement>(null);
  const from = min ?? istToday();
  const picks = moveInQuickPicks(istToday()).filter(
    ([, day]) => day >= from && (!max || day <= max),
  );
  return (
    <div className={`flex min-w-0 flex-col gap-2 ${floatingPicks ? "group relative" : ""}`}>
      <div className="flex gap-2">
        <div className="flex min-w-0 flex-1 flex-col">
          <DateField
            {...field}
            locale={locale}
            value={value}
            onChange={onChange}
            min={from}
            max={max}
          />
        </div>
        <button
          type="button"
          aria-label={t(locale, "date.pick")}
          title={t(locale, "date.pick")}
          onClick={() => {
            const input = native.current;
            if (!input) return;
            input.value = value;
            if (typeof input.showPicker === "function") input.showPicker();
            else input.click();
          }}
          className="relative flex h-11 w-11 shrink-0 items-center justify-center rounded-control border border-line-input bg-surface hover:bg-surface-subtle"
        >
          <svg
            viewBox="0 0 24 24"
            width="20"
            height="20"
            fill="none"
            stroke="currentColor"
            strokeWidth="1.8"
            aria-hidden="true"
          >
            <rect x="3.5" y="5" width="17" height="15.5" rx="2.5" />
            <path d="M3.5 10h17M8 3v4M16 3v4" strokeLinecap="round" />
          </svg>
          <input
            ref={native}
            // eslint-disable-next-line no-restricted-syntax -- only opens the browser calendar; DateField shows and sends the date
            type="date"
            tabIndex={-1}
            aria-hidden="true"
            min={from}
            max={max}
            onChange={(e) => e.target.value && onChange(e.target.value)}
            className="pointer-events-none absolute inset-0 opacity-0"
          />
        </button>
      </div>
      <div
        className={`flex flex-wrap gap-2 ${
          floatingPicks
            ? "lg:invisible lg:absolute lg:left-0 lg:top-full lg:z-10 lg:mt-1 lg:w-max lg:max-w-[min(24rem,90vw)] lg:rounded-card lg:border lg:border-line lg:bg-surface lg:p-2 lg:shadow-float lg:group-focus-within:visible"
            : ""
        }`}
      >
        {picks.map(([key, day]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === day}
            onClick={() => onChange(day)}
            className={`min-h-11 rounded-chip border px-4 text-small font-semibold ${
              value === day
                ? "border-ink bg-ink text-surface"
                : "border-line-input bg-surface text-ink hover:bg-surface-subtle"
            }`}
          >
            {t(locale, key)}
          </button>
        ))}
      </div>
    </div>
  );
}
