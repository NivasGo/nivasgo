"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/**
 * Chooses which property the console works on (remembered in a cookie). One compact line in the header: the
 * name and a chevron (Srini, 2026-12-07). The native select sits on top (transparent), so the menu, keyboard and
 * screen readers stay native; the options show name and locality.
 */
export function PropertySwitcher({
  properties,
  current,
  label,
}: {
  properties: { id: string; name: string; locality: string }[];
  current: string;
  label: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const chosen = properties.find((p) => p.id === current) ?? properties[0];
  return (
    <label className="relative flex min-h-11 min-w-0 items-center gap-1 rounded-control px-1 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus hover:bg-surface-subtle">
      <span className="sr-only">{label}</span>
      <span aria-hidden className="truncate font-semibold text-ink">
        {chosen?.name}
      </span>
      {properties.length > 1 && (
        <svg
          width="16"
          height="16"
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
        disabled={pending || properties.length < 2}
        onChange={(e) => {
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
      </select>
    </label>
  );
}
