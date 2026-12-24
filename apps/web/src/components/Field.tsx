"use client";

import { useId, type ReactNode } from "react";

/**
 * A form field (docs/design/README.md "Search bar, chips and fields"): the same box as a search bar segment: a
 * small muted label above the value, one height and radius from the tokens, a focus ring around the whole box
 * and the error under it. Give the control the `field-control` class and the `id` this passes to `children`:
 *
 *   <Field label="Your name" error={error}>{(id) => <input id={id} className="field-control" />}</Field>
 */
export function Field({
  label,
  error,
  hint,
  children,
  suffix,
  className = "",
  htmlFor,
}: {
  label: ReactNode;
  error?: string | null;
  hint?: ReactNode;
  children: (id: string) => ReactNode;
  /** Something at the end of the box (a "Show" button). */
  suffix?: ReactNode;
  className?: string;
  /** Use when the control already has an id. */
  htmlFor?: string;
}) {
  const auto = useId();
  const id = htmlFor ?? auto;
  return (
    <div className={`flex min-w-0 flex-col gap-1 ${className}`}>
      <div
        className="field-box cursor-text"
        aria-invalid={error ? true : undefined}
        onClick={(e) => {
          if (e.target === e.currentTarget) document.getElementById(id)?.focus();
        }}
      >
        <label htmlFor={id} className="field-label">
          {label}
        </label>
        <div className="flex min-w-0 items-center gap-2">
          <div className="min-w-0 flex-1">{children(id)}</div>
          {suffix}
        </div>
      </div>
      {hint && <p className="px-sp-md text-small text-ink-muted">{hint}</p>}
      {error && (
        <p role="alert" id={`${id}-e`} className="px-sp-md text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
