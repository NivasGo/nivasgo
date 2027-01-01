"use client";

import type { Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Select } from "@/components/ui/Select";

const ADD = "__add__";

/**
 * Chooses which property the console works on (remembered in a cookie). One compact line in the header: the
 * name and a chevron (Srini, 2026-12-07). The menu is our Select (a bottom sheet on phones); the rows show
 * name and locality. For owners the menu ends with "+ Add property"
 * (`add`), which opens the Add property page instead of switching.
 */
export function PropertySwitcher({
  properties,
  current,
  label,
  locale,
  add,
}: {
  properties: { id: string; name: string; locality: string }[];
  current: string;
  label: string;
  locale: Locale;
  add?: { href: string; label: string };
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const chosen = properties.find((p) => p.id === current) ?? properties[0];
  const opens = properties.length > 1 || add != null;
  if (!opens) {
    return (
      <span className="flex min-h-11 min-w-0 items-center px-1 font-semibold text-ink">
        <span className="sr-only">{label}</span>
        <span className="truncate">{chosen?.name}</span>
      </span>
    );
  }
  return (
    <Select
      value={chosen?.id ?? ""}
      disabled={pending}
      ariaLabel={label}
      label={label}
      locale={locale}
      oneLine
      testId="property-switcher"
      onChange={(v) => {
        if (add && v === ADD) {
          router.push(add.href);
          return;
        }
        document.cookie = `nivasgo-owner-p=${v}; path=/; max-age=31536000; samesite=lax`;
        start(() => router.refresh());
      }}
      className="min-h-11 max-w-full rounded-control px-1 font-semibold text-ink hover:bg-surface-subtle"
      options={[
        ...properties.map((p) => ({ value: p.id, label: `${p.name} · ${p.locality}` })),
        ...(add ? [{ value: ADD, label: `+ ${add.label}` }] : []),
      ]}
    />
  );
}
