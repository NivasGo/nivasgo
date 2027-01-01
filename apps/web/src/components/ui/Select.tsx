"use client";

import type { Locale } from "@nivasgo/i18n";
import { useCallback, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { Icon } from "@/components/icons";
import { Chevron, PickerPanel, STRETCH } from "@/components/ui/Overlay";

export type SelectOption = {
  value: string;
  label: string;
  disabled?: boolean;
  /** A short tag after the label (e.g. "Coming soon"). */
  tag?: string;
};

/**
 * Our dropdown in place of the browser's <select> (docs/design/README.md "Pickers"): a trigger in the field's own
 * style and a list of choices that opens under it (a bottom sheet on phones). Rows are 48px; the chosen row has the
 * brand tint and a check mark. Keyboard: Enter, Space or the arrows open it; arrows, Home, End and typing a letter
 * move; Enter or Space chooses; Esc closes; focus returns to the trigger. In a form it behaves like a select: `name`
 * posts the value, `required` blocks an empty submit, and without a value it starts on the first choice.
 */
export function Select({
  id,
  name,
  value,
  defaultValue,
  onChange,
  options,
  label,
  locale,
  placeholder,
  prefix,
  className = "",
  wrapperClassName,
  disabled = false,
  required = false,
  submitOnChange = false,
  form,
  ariaLabel,
  ariaDescribedBy,
  testId,
  oneLine,
}: {
  id?: string;
  name?: string;
  value?: string;
  defaultValue?: string;
  onChange?: (value: string) => void;
  options: readonly SelectOption[];
  /** Names the list (and the sheet's title on phones). */
  label: string;
  locale: Locale;
  /** Shown when no choice matches the value; without it the first choice shows, as a native select does. */
  placeholder?: string;
  /** Before the value inside the trigger (an icon, "Sort by:"). */
  prefix?: ReactNode;
  /** Classes for the trigger button (the field's look). */
  className?: string;
  wrapperClassName?: string;
  disabled?: boolean;
  required?: boolean;
  /** Submit the surrounding form after a choice (filters that apply at once). */
  submitOnChange?: boolean;
  form?: string;
  ariaLabel?: string;
  ariaDescribedBy?: string;
  testId?: string;
  /** Header pickers stay on one line (cut with …); everywhere else a long choice wraps. */
  oneLine?: boolean;
}) {
  const uid = useId();
  const listId = `${uid}-list`;
  const trigger = useRef<HTMLButtonElement>(null);
  const proxy = useRef<HTMLInputElement>(null);
  const typed = useRef({ text: "", at: 0 });
  const [inner, setInner] = useState(
    () => defaultValue ?? (placeholder ? "" : (options[0]?.value ?? "")),
  );
  const current = value ?? inner;
  const selected =
    options.find((o) => o.value === current) ?? (placeholder ? undefined : options[0]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(0);

  const enabledFrom = (start: number, step: 1 | -1) => {
    for (let i = start; i >= 0 && i < options.length; i += step)
      if (!options[i]?.disabled) return i;
    return -1;
  };
  const show = () => {
    if (disabled) return;
    const i = selected ? options.indexOf(selected) : -1;
    setActive(i >= 0 && !options[i]?.disabled ? i : enabledFrom(0, 1));
    setOpen(true);
  };
  const close = useCallback((restoreFocus: boolean) => {
    setOpen(false);
    if (restoreFocus) trigger.current?.focus({ preventScroll: true });
  }, []);
  const choose = (i: number) => {
    const o = options[i];
    if (!o || o.disabled) return;
    if (value === undefined) setInner(o.value);
    close(true);
    if (o.value !== current) {
      onChange?.(o.value);
      if (submitOnChange) {
        setTimeout(() => {
          const f = proxy.current?.form ?? trigger.current?.closest("form");
          f?.requestSubmit();
        }, 0);
      }
    }
  };

  const onListKey = (e: KeyboardEvent<HTMLUListElement>) => {
    const move = (i: number) => {
      if (i < 0) return;
      e.preventDefault();
      setActive(i);
      document.getElementById(`${uid}-o${i}`)?.scrollIntoView({ block: "nearest" });
    };
    switch (e.key) {
      case "ArrowDown":
        return move(enabledFrom(active + 1, 1));
      case "ArrowUp":
        return move(enabledFrom(active - 1, -1));
      case "Home":
        return move(enabledFrom(0, 1));
      case "End":
        return move(enabledFrom(options.length - 1, -1));
      case "Enter":
      case " ":
        e.preventDefault();
        return choose(active);
    }
    if (e.key.length === 1 && !e.ctrlKey && !e.metaKey && !e.altKey) {
      // Typing jumps to the next choice that starts with what was typed in the last half second.
      const now = e.timeStamp;
      typed.current = {
        text: (now - typed.current.at < 500 ? typed.current.text : "") + e.key.toLowerCase(),
        at: now,
      };
      const q = typed.current.text;
      const order = [...options.keys()].map(
        (k) => (k + active + (q.length === 1 ? 1 : 0)) % options.length,
      );
      const hit = order.find(
        (k) => !options[k]?.disabled && options[k]?.label.toLowerCase().startsWith(q),
      );
      if (hit !== undefined) move(hit);
    }
  };

  const full = /(^|\s)(w-full|flex-1)(\s|$)/.test(className);
  return (
    <span className={wrapperClassName ?? `inline-grid min-w-0 max-w-full ${full ? "w-full" : ""}`}>
      <button
        ref={trigger}
        id={id}
        type="button"
        role="combobox"
        aria-haspopup="listbox"
        aria-expanded={open}
        aria-controls={open ? listId : undefined}
        aria-label={ariaLabel}
        aria-describedby={ariaDescribedBy}
        aria-required={required || undefined}
        disabled={disabled}
        data-testid={testId}
        onClick={() => (open ? close(false) : show())}
        onKeyDown={(e) => {
          if (e.key === "ArrowDown" || e.key === "ArrowUp") {
            e.preventDefault();
            show();
          }
        }}
        className={`flex min-w-0 cursor-pointer items-center gap-2 text-left ${STRETCH} disabled:cursor-not-allowed disabled:opacity-60 ${className}`}
      >
        {prefix}
        <span
          className={`min-w-0 flex-1 ${oneLine ? "truncate" : "break-words leading-tight"} ${selected ? "" : "text-ink-subtle"}`}
        >
          {selected?.label ?? placeholder}
        </span>
        <Chevron open={open} />
      </button>
      {(name !== undefined || required) && (
        <input
          ref={proxy}
          name={name}
          form={form}
          value={selected?.value ?? ""}
          required={required}
          disabled={disabled}
          tabIndex={-1}
          aria-hidden="true"
          onChange={() => {}}
          onFocus={() => trigger.current?.focus()}
          className="pointer-events-none absolute bottom-0 left-4 h-px w-px opacity-0"
        />
      )}
      <PickerPanel
        open={open}
        onClose={close}
        trigger={trigger}
        label={label}
        locale={locale}
        role="presentation"
      >
        <ul
          id={listId}
          role="listbox"
          aria-label={label}
          tabIndex={-1}
          data-autofocus
          aria-activedescendant={active >= 0 ? `${uid}-o${active}` : undefined}
          onKeyDown={onListKey}
          className="flex flex-col gap-0.5 outline-none"
        >
          {options.map((o, i) => {
            const on = o.value === selected?.value;
            return (
              <li
                key={o.value}
                id={`${uid}-o${i}`}
                role="option"
                aria-selected={on}
                aria-disabled={o.disabled || undefined}
                onPointerDown={(e) => e.preventDefault()}
                onPointerEnter={() => !o.disabled && setActive(i)}
                onClick={() => choose(i)}
                className={`flex min-h-12 items-center gap-3 rounded-control px-3 text-body ${
                  o.disabled
                    ? "cursor-not-allowed text-ink-subtle"
                    : `cursor-pointer text-ink ${on ? "bg-accent-tint font-semibold" : i === active ? "bg-surface-subtle" : ""}`
                } ${i === active && !o.disabled ? "ring-2 ring-inset ring-focus/40 [[data-modality=pointer]_&]:ring-0" : ""}`}
              >
                <span className="min-w-0 flex-1 whitespace-nowrap">{o.label}</span>
                {o.tag && (
                  <span className="shrink-0 rounded-chip bg-surface-subtle px-2 py-0.5 text-small font-medium text-ink-muted">
                    {o.tag}
                  </span>
                )}
                {on && <Icon name="check" size={18} className="shrink-0 text-accent-text" />}
              </li>
            );
          })}
        </ul>
      </PickerPanel>
    </span>
  );
}
