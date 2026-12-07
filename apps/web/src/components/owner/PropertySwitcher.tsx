"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

const ADD = "__add__";

/**
 * Chooses which PG the console works on (remembered in a cookie). For owners the menu ends with "+ Add property"
 * (`add`), which opens the Add property page instead of switching.
 */
export function PropertySwitcher({
  properties,
  current,
  label,
  add,
}: {
  properties: { id: string; name: string; locality: string }[];
  current: string;
  label: string;
  add?: { href: string; label: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const chosen = properties.find((p) => p.id === current) ?? properties[0];
  const opens = properties.length > 1 || add != null;
  // The closed control shows the name on one line and the locality under it, each cut with an ellipsis;
  // the native select sits on top (transparent) so the menu, keyboard and screen readers stay native.
  return (
    <label className="flex flex-col gap-1 rounded-control border border-line bg-surface-subtle px-3 py-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
      <span className="text-label text-ink-muted">{label}</span>
      <span className="relative flex min-h-11 items-center gap-2">
        <span aria-hidden className="flex min-w-0 flex-1 flex-col">
          <span className="truncate font-semibold text-ink">{chosen?.name}</span>
          {chosen?.locality && (
            <span className="truncate text-small text-ink-muted">{chosen.locality}</span>
          )}
        </span>
        {opens && (
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2"
            className="shrink-0 text-ink"
          >
            <path d="M6 9l6 6 6-6" />
          </svg>
        )}
        <select
          value={current}
          disabled={pending || !opens}
          onChange={(e) => {
            if (add && e.target.value === ADD) {
              router.push(add.href);
              return;
            }
            document.cookie = `nivasgo-owner-p=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
            start(() => router.refresh());
          }}
          className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0 disabled:cursor-default"
        >
          {properties.map((p) => (
            <option key={p.id} value={p.id}>
              {p.name} · {p.locality}
            </option>
          ))}
          {add && <option value={ADD}>+ {add.label}</option>}
        </select>
      </span>
    </label>
  );
}
