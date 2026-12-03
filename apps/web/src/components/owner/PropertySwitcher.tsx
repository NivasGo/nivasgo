"use client";

import { useRouter } from "next/navigation";
import { useTransition } from "react";

/** Chooses which PG the console works on (remembered in a cookie). */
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
  return (
    <label className="flex flex-col gap-1 rounded-control border border-line bg-surface-subtle px-3 py-2">
      <span className="text-label text-ink-muted">{label}</span>
      <select
        value={current}
        disabled={pending || properties.length < 2}
        onChange={(e) => {
          document.cookie = `nivasgo-owner-p=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
          start(() => router.refresh());
        }}
        className="min-h-11 bg-transparent font-semibold text-ink"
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
