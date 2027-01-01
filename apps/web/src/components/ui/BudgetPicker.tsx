"use client";

import { formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useCallback, useId, useRef, useState } from "react";
import { Chevron, PickerPanel, STRETCH } from "@/components/ui/Overlay";
import { BUDGETS } from "@/lib/search";

/** Rent per bed per month in rupees; either end may be open. `null` is "Any budget". */
export type Budget = { min?: number; max?: number } | null;

const same = (a: Budget, b: Budget) =>
  (a?.min ?? null) === (b?.min ?? null) && (a?.max ?? null) === (b?.max ?? null);

/** "Under ₹6,000", "₹6,000 – ₹9,000", "Above ₹12,000" or "Any budget". */
export function budgetLabel(locale: Locale, b: Budget): string {
  const rupees = (r: number) => formatPaise(r * 100);
  if (!b || (b.min == null && b.max == null)) return t(locale, "budget.any");
  if (b.min != null && b.max != null)
    return t(locale, "budget.range", { min: rupees(b.min), max: rupees(b.max) });
  if (b.max != null) return t(locale, "budget.under", { max: rupees(b.max) });
  return t(locale, "budget.over", { min: rupees(b.min ?? 0) });
}

/**
 * The search bar's Budget (docs/design/README.md "Pickers"): a field that opens range chips (Any budget, Under
 * ₹6,000, ₹6,000 – ₹9,000, ₹9,000 – ₹12,000, Above ₹12,000) and an optional custom min–max with Apply; a bottom
 * sheet on phones. A chip applies at once and closes; focus returns to the field.
 */
export function BudgetPicker({
  id,
  locale,
  value,
  onChange,
  className = "",
}: {
  id?: string;
  locale: Locale;
  value: Budget;
  onChange: (b: Budget) => void;
  className?: string;
}) {
  const uid = useId();
  const trigger = useRef<HTMLButtonElement>(null);
  const [open, setOpen] = useState(false);
  const [min, setMin] = useState("");
  const [max, setMax] = useState("");
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, []);
  const show = () => {
    const preset = BUDGETS.some((b) => same(b, value));
    setMin(!preset && value?.min != null ? String(value.min) : "");
    setMax(!preset && value?.max != null ? String(value.max) : "");
    setOpen(true);
  };
  const pick = (b: Budget) => {
    onChange(b);
    close(true);
  };
  const num = (s: string) => (s.trim() === "" ? undefined : Math.round(Number(s)));
  const lo = num(min);
  const hi = num(max);
  const bad =
    (lo !== undefined && (!Number.isFinite(lo) || lo < 0)) ||
    (hi !== undefined && (!Number.isFinite(hi) || hi <= 0)) ||
    (lo !== undefined && hi !== undefined && lo >= hi);
  const chips: Budget[] = [null, ...BUDGETS];
  const input =
    "h-11 w-full min-w-0 rounded-field border border-line-input bg-surface px-3 text-body text-ink tabular-nums";

  return (
    <>
      <button
        ref={trigger}
        id={id}
        type="button"
        aria-haspopup="dialog"
        aria-expanded={open}
        onClick={() => (open ? close(false) : show())}
        className={`flex min-w-0 cursor-pointer items-center gap-2 text-left ${STRETCH} ${className}`}
      >
        <span
          className={`min-w-0 flex-1 break-words leading-tight ${value ? "" : "text-ink-subtle"}`}
        >
          {budgetLabel(locale, value)}
        </span>
        <Chevron open={open} />
      </button>
      <PickerPanel
        open={open}
        onClose={close}
        trigger={trigger}
        label={t(locale, "budget.label")}
        locale={locale}
        trap
        minWidth="min(22rem, calc(100vw - 1rem))"
        className="sm:p-sp-sm"
      >
        <div className="flex flex-col gap-sp-md px-1.5 pb-1 pt-1 sm:px-1">
          <div
            role="group"
            aria-label={t(locale, "budget.label")}
            className="flex flex-wrap gap-sp-sm"
          >
            {chips.map((b, i) => (
              <button
                key={i}
                type="button"
                aria-pressed={same(b, value)}
                data-autofocus={same(b, value) ? true : undefined}
                onClick={() => pick(b)}
                className="filter-chip"
              >
                {budgetLabel(locale, b)}
              </button>
            ))}
          </div>
          <form
            className="flex flex-col gap-sp-sm border-t border-line pt-sp-md"
            onSubmit={(e) => {
              e.preventDefault();
              e.stopPropagation();
              if (bad) return;
              pick(lo === undefined && hi === undefined ? null : { min: lo, max: hi });
            }}
          >
            <p className="text-small font-semibold text-ink-muted">{t(locale, "budget.custom")}</p>
            <div className="flex items-end gap-sp-sm">
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-small text-ink-muted">
                {t(locale, "filters.rentMinShort")}
                <input
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={min}
                  onChange={(e) => setMin(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  aria-invalid={bad || undefined}
                  aria-describedby={bad ? `${uid}-err` : undefined}
                  className={input}
                />
              </label>
              <label className="flex min-w-0 flex-1 flex-col gap-1 text-small text-ink-muted">
                {t(locale, "filters.rentMaxShort")}
                <input
                  inputMode="numeric"
                  pattern="[0-9]*"
                  value={max}
                  onChange={(e) => setMax(e.target.value.replace(/\D/g, "").slice(0, 6))}
                  aria-invalid={bad || undefined}
                  aria-describedby={bad ? `${uid}-err` : undefined}
                  className={input}
                />
              </label>
              <button
                type="submit"
                disabled={bad || (lo === undefined && hi === undefined)}
                className="flex h-11 shrink-0 items-center rounded-field bg-ink px-sp-md font-semibold text-surface hover:bg-ink-hover disabled:opacity-50"
              >
                {t(locale, "budget.apply")}
              </button>
            </div>
            {bad && (
              <p id={`${uid}-err`} className="text-small text-danger">
                {t(locale, "filters.rentInvalid")}
              </p>
            )}
          </form>
        </div>
      </PickerPanel>
    </>
  );
}
