"use client";

import {
  formatNumericDate,
  maskNumericDate,
  parseNumericDate,
  t,
  type Locale,
} from "@nivasgo/i18n";
import { useEffect, useId, useRef, useState } from "react";

/**
 * A date the person types as DD/MM/YYYY (en-IN), whatever the browser's language (follow-up 9: the native
 * `<input type="date">` showed 12/01/2026 in US order). Values in and out are ISO "YYYY-MM-DD", so forms and the
 * API are unchanged: `name` posts the ISO date through a hidden input; `onChange` gets the ISO date ("" when
 * cleared). Out-of-range or impossible dates block the form with a reason in en/te. A copy lives in apps/admin
 * (apps/admin/src/components/DateField.tsx); keep the two in step.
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
  className,
  id,
  ariaLabel,
  placeholder,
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
  className?: string;
  id?: string;
  ariaLabel?: string;
  /** Shown while the field is empty and not focused (e.g. "Any time"); DD/MM/YYYY once focused. */
  placeholder?: string;
}) {
  const ref = useRef<HTMLInputElement>(null);
  const errorId = useId();
  const [text, setText] = useState(() => formatNumericDate(value ?? defaultValue));
  const [touched, setTouched] = useState(false);
  const [focused, setFocused] = useState(false);
  const iso = parseNumericDate(text) ?? "";

  // A controlled value changed from outside (a "Clear" link, a reset): show it. The typed text owns the
  // field otherwise (React's "adjust state when a prop changes" pattern, no effect).
  const [lastValue, setLastValue] = useState(value);
  if (value !== lastValue) {
    setLastValue(value);
    if (value !== undefined && value !== iso) setText(formatNumericDate(value));
  }

  const problem =
    text === ""
      ? required
        ? t(locale, "date.required")
        : ""
      : !iso
        ? t(locale, "date.invalid")
        : min && iso < min
          ? t(locale, "date.tooEarly", { date: formatNumericDate(min) })
          : max && iso > max
            ? t(locale, "date.tooLate", { date: formatNumericDate(max) })
            : "";

  useEffect(() => {
    ref.current?.setCustomValidity(problem);
  }, [problem]);

  const showError = touched && problem !== "";
  return (
    <>
      <input
        ref={ref}
        id={id}
        type="text"
        inputMode="numeric"
        autoComplete="off"
        maxLength={10}
        placeholder={placeholder && !focused ? placeholder : t(locale, "date.placeholder")}
        aria-label={ariaLabel}
        aria-invalid={showError || undefined}
        aria-describedby={showError ? errorId : undefined}
        required={required}
        disabled={disabled}
        value={text}
        onChange={(e) => {
          const next = maskNumericDate(e.target.value);
          setText(next);
          const parsed = parseNumericDate(next);
          if (next === "") onChange?.("");
          else if (parsed) onChange?.(parsed);
        }}
        onFocus={() => setFocused(true)}
        onBlur={() => {
          setFocused(false);
          setTouched(true);
        }}
        onInvalid={() => setTouched(true)}
        className={className}
      />
      {name && <input type="hidden" name={name} value={iso} disabled={disabled} />}
      {showError && (
        <span id={errorId} className="text-small text-danger">
          {problem}
        </span>
      )}
    </>
  );
}
