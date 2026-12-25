"use client";

import type { Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Select } from "@/components/ui/Select";

/**
 * Which properties Today shows (Srini, request 2026-12-13): "All properties" or one. One compact control (our
 * Select: a menu, or a bottom sheet on phones). It only filters Today (the `p` query value); the header
 * switcher, which scopes the other pages, is left alone.
 */
export function TodayFilter({
  properties,
  current,
  allLabel,
  label,
  locale,
}: {
  properties: { id: string; name: string }[];
  /** A property id, or "all". */
  current: string;
  allLabel: string;
  label: string;
  locale: Locale;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  return (
    <Select
      value={current}
      disabled={pending}
      ariaLabel={label}
      label={label}
      locale={locale}
      onChange={(v) => start(() => router.replace(`/owner?p=${v}`))}
      className="min-h-11 rounded-control bg-surface-subtle ps-3 pe-2 font-semibold text-ink"
      wrapperClassName="relative inline-grid w-fit min-w-0 max-w-full"
      options={[
        { value: "all", label: allLabel },
        ...properties.map((p) => ({ value: p.id, label: p.name })),
      ]}
    />
  );
}
