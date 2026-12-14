"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/**
 * Which properties Today shows (Srini, request 2026-12-13): "All properties" or one. One compact control, a native
 * select (menu, keyboard and screen readers stay native). It only filters Today (the `p` query value); the header
 * switcher, which scopes the other pages, is left alone.
 */
export function TodayFilter({
  properties,
  current,
  allLabel,
  label,
}: {
  properties: { id: string; name: string }[];
  /** A property id, or "all". */
  current: string;
  allLabel: string;
  label: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="relative flex min-h-11 w-fit max-w-full items-center gap-2 rounded-control bg-surface-subtle ps-3 pe-2 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
      <span className="sr-only">{label}</span>
      <span aria-hidden className="truncate font-semibold text-ink">
        {current === "all"
          ? allLabel
          : (properties.find((p) => p.id === current)?.name ?? allLabel)}
      </span>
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
      <select
        value={current}
        disabled={pending}
        aria-label={label}
        onChange={(e) => start(() => router.replace(`/owner?p=${e.target.value}`))}
        className="absolute inset-0 size-full cursor-pointer appearance-none opacity-0"
      >
        <option value="all">{allLabel}</option>
        {properties.map((p) => (
          <option key={p.id} value={p.id}>
            {p.name}
          </option>
        ))}
      </select>
    </label>
  );
}
