"use client";

import { formatDate, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useCallback, useEffect, useId, useRef, useState, type KeyboardEvent } from "react";
import { Icon } from "@/components/icons";
import { PickerPanel, STRETCH } from "@/components/ui/Overlay";

const IST = "Asia/Kolkata";
const intl = (locale: Locale) => `${locale}-IN`;
const at = (iso: string) => new Date(`${iso}T12:00:00+05:30`);
const pad = (n: number) => String(n).padStart(2, "0");
const isoOf = (y: number, m: number, d: number) =>
  new Date(Date.UTC(y, m, d)).toISOString().slice(0, 10);
const parts = (iso: string) => iso.split("-").map(Number) as [number, number, number];
const todayIso = () => new Intl.DateTimeFormat("en-CA", { timeZone: IST }).format(new Date());
const weekdayOf = (iso: string) => (new Date(`${iso}T00:00:00Z`).getUTCDay() + 6) % 7; // Monday = 0
const addDays = (iso: string, n: number) => {
  const [y, m, d] = parts(iso);
  return isoOf(y, m - 1, d + n);
};
/** Same day of the month `n` months on, clamped to that month's last day. */
const addMonths = (iso: string, n: number) => {
  const [y, m, d] = parts(iso);
  const last = new Date(Date.UTC(y, m - 1 + n + 1, 0)).getUTCDate();
  return isoOf(y, m - 1 + n, Math.min(d, last));
};
const clamp = (iso: string, min?: string, max?: string) =>
  min && iso < min ? min : max && iso > max ? max : iso;

/** A chosen day ("YYYY-MM-DD"), as against a period value such as "this-week". */
const isDay = (v: string) => /^\d{4}-\d{2}-\d{2}$/.test(v);

/**
 * A date picked from our calendar (docs/design/README.md "Pickers"), never typed and never the browser's own
 * picker: the field shows "Wed, 30 Dec"; a tap opens a month grid (a bottom sheet on phones) with days before `min`
 * or after `max` disabled, optional quick picks on top and Clear when the date is optional. The month title opens a
 * month view for dates further off. Keyboard: arrows move a day or a week, PageUp/PageDown a month (with Shift a
 * year), Home/End the week, Enter chooses, Esc closes; focus returns to the field. Values in and out are ISO
 * "YYYY-MM-DD": `name` posts it through a hidden input, `onChange` gets it ("" when cleared), `required` blocks an
 * empty submit with a reason in the person's language. (apps/admin keeps its typed DateField.)
 */
export function DateField({
  locale,
  name,
  value,
  defaultValue,
  onChange,
  min,
  max,
  required,
  disabled,
  className = "",
  id,
  ariaLabel,
  placeholder,
  quickPicks,
  clearable,
}: {
  locale: Locale;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (iso: string) => void;
  min?: string;
  max?: string;
  required?: boolean;
  disabled?: boolean;
  /** Classes for the field button (the field's look). */
  className?: string;
  id?: string;
  ariaLabel?: string;
  /** Shown while no date is chosen (e.g. "Any time"); default "Pick a date". */
  placeholder?: string;
  /** Chips above the month grid: a label key and its value, an ISO day or a period name (the field then shows the
   * label). */
  quickPicks?: readonly (readonly [MessageKey, string])[];
  /** Offer Clear in the calendar (default: when not required). */
  clearable?: boolean;
}) {
  const errorId = useId();
  const titleId = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const proxy = useRef<HTMLInputElement>(null);
  const grid = useRef<HTMLDivElement>(null);
  const [inner, setInner] = useState(defaultValue ?? "");
  const iso = value ?? inner;
  const [open, setOpen] = useState(false);
  const [view, setView] = useState<"days" | "months">("days");
  const [focus, setFocus] = useState(() => clamp(isDay(iso) ? iso : todayIso(), min, max));
  const [keyed, setKeyed] = useState(false);
  const [touched, setTouched] = useState(false);
  const problem = required && !iso ? t(locale, "date.required") : "";
  const today = todayIso();
  const canClear = (clearable ?? !required) && iso !== "";

  useEffect(() => {
    proxy.current?.setCustomValidity(problem);
  }, [problem]);

  // Arrow keys move focus to the new day once it is rendered (another month re-renders the grid).
  useEffect(() => {
    if (open && keyed && view === "days")
      grid.current?.querySelector<HTMLElement>(`[data-day="${focus}"]`)?.focus();
  }, [focus, open, keyed, view]);

  const show = () => {
    if (disabled) return;
    setFocus(clamp(isDay(iso) ? iso : today, min, max));
    setView("days");
    setKeyed(false);
    setOpen(true);
  };
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    setTouched(true);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, []);
  const choose = (day: string) => {
    if (value === undefined) setInner(day);
    onChange?.(day);
    close(true);
  };
  const blocked = (day: string) => (!!min && day < min) || (!!max && day > max);
  const period = isDay(iso) ? undefined : quickPicks?.find(([, v]) => v === iso)?.[0];
  const shown = period ? t(locale, period) : isDay(iso) ? formatDate(locale, at(iso)) : "";

  const [fy, fm, fd] = parts(focus);
  const fmt = (o: Intl.DateTimeFormatOptions, iso: string) =>
    new Intl.DateTimeFormat(intl(locale), { timeZone: IST, ...o }).format(at(iso));
  const firstWeekday = weekdayOf(isoOf(fy, fm - 1, 1));
  const daysIn = new Date(Date.UTC(fy, fm, 0)).getUTCDate();
  const cells: (string | null)[] = [
    ...Array<null>(firstWeekday).fill(null),
    ...Array.from({ length: daysIn }, (_, i) => isoOf(fy, fm - 1, i + 1)),
  ];
  const weeks: (string | null)[][] = [];
  for (let i = 0; i < cells.length; i += 7) weeks.push(cells.slice(i, i + 7));
  // 1 Jan 2024 was a Monday.
  const weekdays = Array.from({ length: 7 }, (_, i) => isoOf(2024, 0, 1 + i));
  const monthKey = (y: number, m: number) => `${y}-${pad(m)}`;
  const minMonth = min?.slice(0, 7);
  const maxMonth = max?.slice(0, 7);
  const days = view === "days";
  const canPrev = days
    ? !minMonth || monthKey(fy, fm) > minMonth
    : !min || String(fy - 1) >= min.slice(0, 4);
  const canNext = days
    ? !maxMonth || monthKey(fy, fm) < maxMonth
    : !max || String(fy + 1) <= max.slice(0, 4);
  const go = (n: number) => setFocus(clamp(addMonths(focus, days ? n : n * 12), min, max));

  const onGridKey = (e: KeyboardEvent<HTMLDivElement>) => {
    const step: Record<string, () => string> = {
      ArrowLeft: () => addDays(focus, -1),
      ArrowRight: () => addDays(focus, 1),
      ArrowUp: () => addDays(focus, -7),
      ArrowDown: () => addDays(focus, 7),
      Home: () => addDays(focus, -weekdayOf(focus)),
      End: () => addDays(focus, 6 - weekdayOf(focus)),
      PageUp: () => addMonths(focus, e.shiftKey ? -12 : -1),
      PageDown: () => addMonths(focus, e.shiftKey ? 12 : 1),
    };
    const next = step[e.key];
    if (!next) return;
    e.preventDefault();
    setKeyed(true);
    setFocus(clamp(next(), min, max));
  };

  const navButton =
    "flex size-11 items-center justify-center rounded-chip text-ink hover:bg-surface-subtle disabled:opacity-30 disabled:hover:bg-transparent";
  const full = /(^|\s)(w-full|flex-1)(\s|$)/.test(className);
  return (
    <span className={`inline-flex min-w-0 max-w-full flex-col ${full ? "w-full" : ""}`}>
      <button
        ref={trigger}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        aria-label={ariaLabel}
        aria-describedby={touched && problem ? errorId : undefined}
        disabled={disabled}
        onClick={() => (open ? close(false) : show())}
        className={`flex min-w-0 cursor-pointer items-center gap-2 text-left ${STRETCH} disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
      >
        <span className={`min-w-0 flex-1 truncate ${iso ? "" : "text-ink-subtle"}`}>
          {shown || (placeholder ?? t(locale, "date.pick"))}
        </span>
        <Icon name="calendar" size={18} className="shrink-0 text-ink-muted" />
      </button>
      {(name !== undefined || required) && (
        <input
          ref={proxy}
          name={name}
          value={iso}
          required={required}
          disabled={disabled}
          tabIndex={-1}
          aria-hidden="true"
          onChange={() => {}}
          onFocus={() => trigger.current?.focus()}
          onInvalid={() => setTouched(true)}
          className="pointer-events-none absolute bottom-0 left-4 h-px w-px opacity-0"
        />
      )}
      {touched && problem && (
        <span id={errorId} className="text-small text-danger">
          {problem}
        </span>
      )}
      <PickerPanel
        open={open}
        onClose={close}
        trigger={trigger}
        label={ariaLabel ?? t(locale, "date.pick")}
        locale={locale}
        trap
        minWidth="min(21.5rem, calc(100vw - 1rem))"
        className="sm:p-sp-sm"
      >
        <div className="flex flex-col gap-sp-sm">
          {quickPicks && quickPicks.length > 0 && (
            <div className="flex flex-wrap gap-sp-sm px-1 pt-1">
              {quickPicks
                .filter(([, day]) => !isDay(day) || !blocked(day))
                .map(([key, day]) => (
                  <button
                    key={key}
                    type="button"
                    aria-pressed={iso === day}
                    onClick={() => choose(day)}
                    className="filter-chip"
                  >
                    {t(locale, key)}
                  </button>
                ))}
            </div>
          )}
          <div className="flex items-center justify-between">
            <button
              type="button"
              aria-label={days ? t(locale, "date.prevMonth") : String(fy - 1)}
              disabled={!canPrev}
              onClick={() => go(-1)}
              className={navButton}
            >
              <Icon name="chevron-left" size={20} />
            </button>
            <button
              type="button"
              id={titleId}
              aria-live="polite"
              onClick={() => setView(days ? "months" : "days")}
              className="flex min-h-11 items-center gap-1 rounded-chip px-3 text-value font-semibold text-ink hover:bg-surface-subtle"
            >
              {days ? fmt({ month: "long", year: "numeric" }, focus) : fy}
              <Icon name="chevron-down" size={16} className={days ? "" : "rotate-180"} />
            </button>
            <button
              type="button"
              aria-label={days ? t(locale, "date.nextMonth") : String(fy + 1)}
              disabled={!canNext}
              onClick={() => go(1)}
              className={navButton}
            >
              <Icon name="chevron-right" size={20} />
            </button>
          </div>
          {!days ? (
            <div className="grid grid-cols-3 gap-1 pb-1">
              {Array.from({ length: 12 }, (_, i) => {
                const k = monthKey(fy, i + 1);
                const off = (!!minMonth && k < minMonth) || (!!maxMonth && k > maxMonth);
                const on = i + 1 === fm;
                const last = new Date(Date.UTC(fy, i + 1, 0)).getUTCDate();
                return (
                  <button
                    key={k}
                    type="button"
                    disabled={off}
                    aria-pressed={on}
                    onClick={() => {
                      setFocus(clamp(isoOf(fy, i, Math.min(fd, last)), min, max));
                      setView("days");
                    }}
                    className={`min-h-11 rounded-control text-body ${
                      on ? "bg-ink font-semibold text-surface" : "text-ink hover:bg-surface-subtle"
                    } disabled:text-ink-subtle disabled:opacity-50 disabled:hover:bg-transparent`}
                  >
                    {fmt({ month: "short" }, isoOf(fy, i, 15))}
                  </button>
                );
              })}
            </div>
          ) : (
            <div ref={grid} role="grid" aria-labelledby={titleId} onKeyDown={onGridKey}>
              <div role="row" className="grid grid-cols-7">
                {weekdays.map((w) => (
                  <span
                    key={w}
                    role="columnheader"
                    aria-label={fmt({ weekday: "long" }, w)}
                    className="flex h-8 items-center justify-center text-small font-semibold text-ink-muted"
                  >
                    {fmt({ weekday: "narrow" }, w)}
                  </span>
                ))}
              </div>
              {weeks.map((week, wi) => (
                <div key={wi} role="row" className="grid grid-cols-7">
                  {Array.from({ length: 7 }, (_, di) => {
                    const day = week[di] ?? null;
                    if (!day) return <span key={di} role="gridcell" />;
                    const on = day === iso;
                    const off = blocked(day);
                    return (
                      <span
                        key={day}
                        role="gridcell"
                        aria-selected={on}
                        className="flex justify-center"
                      >
                        <button
                          type="button"
                          data-day={day}
                          tabIndex={day === focus ? 0 : -1}
                          data-autofocus={day === focus ? true : undefined}
                          disabled={off}
                          aria-label={fmt(
                            { weekday: "long", day: "numeric", month: "long", year: "numeric" },
                            day,
                          )}
                          aria-current={day === today ? "date" : undefined}
                          onClick={() => choose(day)}
                          onFocus={() => setFocus(day)}
                          className={`flex size-11 items-center justify-center rounded-full text-body tabular-nums ${
                            on
                              ? "bg-ink font-semibold text-surface"
                              : off
                                ? "cursor-not-allowed text-ink-subtle opacity-50"
                                : `text-ink hover:bg-surface-subtle ${day === today ? "font-semibold ring-1 ring-inset ring-ink-muted" : ""}`
                          }`}
                        >
                          {Number(day.slice(8))}
                        </button>
                      </span>
                    );
                  })}
                </div>
              ))}
            </div>
          )}
          {canClear && (
            <div className="flex justify-end border-t border-line pt-1">
              <button
                type="button"
                onClick={() => choose("")}
                className="min-h-11 rounded-chip px-3 text-small font-semibold text-ink underline-offset-4 hover:underline"
              >
                {t(locale, "date.clear")}
              </button>
            </div>
          )}
        </div>
      </PickerPanel>
    </span>
  );
}
