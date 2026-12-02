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
    <label className="flex flex-col gap-1 rounded-control bg-[#1E524C] px-3 py-2">
      <span className="text-[11px] text-[#9FC2BC]">{label}</span>
      <select
        value={current}
        disabled={pending || properties.length < 2}
        onChange={(e) => {
          document.cookie = `nivasgo-owner-p=${e.target.value}; path=/; max-age=31536000; samesite=lax`;
          start(() => router.refresh());
        }}
        className="min-h-11 bg-transparent font-semibold text-ground outline-none [&>option]:text-ink-900"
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
