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
   * Show the quick picks as a panel under the field while it has focus instead of a row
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
    <div className={`flex min-w-0 flex-col gap-sp-sm ${floatingPicks ? "group relative" : ""}`}>
      <div className="flex items-center gap-sp-xs">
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
          className="relative flex size-6 shrink-0 items-center justify-center text-ink-muted before:absolute before:-inset-3 before:content-[''] hover:text-ink"
        >
          <svg
            viewBox="0 0 24 24"
            width="18"
            height="18"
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
        className={`flex-wrap gap-sp-sm ${
          floatingPicks
            ? // hidden, not invisible: an invisible panel still widened the page on a 320px phone
              "absolute left-0 top-full z-10 mt-1 hidden w-max max-w-[min(24rem,90vw)] rounded-card border border-line bg-surface p-sp-sm shadow-float group-focus-within:flex"
            : "flex"
        }`}
      >
        {picks.map(([key, day]) => (
          <button
            key={key}
            type="button"
            aria-pressed={value === day}
            onClick={() => onChange(day)}
            className="filter-chip"
          >
            {t(locale, key)}
          </button>
        ))}
      </div>
    </div>
  );
}
