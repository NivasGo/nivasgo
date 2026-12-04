"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

export type CityOption = { slug: string; name: string };

/** City select in the header. Remembers the choice in a cookie and opens that city's page. */
export function CityPicker({
  cities,
  current,
  label,
}: {
  cities: CityOption[];
  current: string;
  label: string;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <label className="relative flex h-11 items-center gap-2 rounded-chip border border-line bg-surface pl-3.5 pr-3 hover:bg-surface-subtle">
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
      >
        <path d="M12 21s-7-6.1-7-11a7 7 0 0 1 14 0c0 4.9-7 11-7 11z" />
        <circle cx="12" cy="10" r="2.5" />
      </svg>
      <span className="sr-only">{label}</span>
      <select
        value={current}
        disabled={pending}
        onChange={(e) => {
          const city = e.target.value;
          document.cookie = `nivasgo-city=${city}; path=/; max-age=31536000; samesite=lax`;
          start(() => router.push(`/places/${city}`));
        }}
        className="appearance-none bg-transparent pr-5 text-body font-medium text-ink"
      >
        {cities.map((c) => (
          <option key={c.slug} value={c.slug}>
            {c.name}
          </option>
        ))}
      </select>
      <svg
        width="14"
        height="14"
        viewBox="0 0 24 24"
        aria-hidden="true"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        className="pointer-events-none absolute right-3"
      >
        <path d="M6 9l6 6 6-6" />
      </svg>
    </label>
  );
}
