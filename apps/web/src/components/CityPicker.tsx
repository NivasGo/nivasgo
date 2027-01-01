"use client";

import { t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Icon } from "@/components/icons";
import { Select } from "@/components/ui/Select";

export type CityOption = { slug: string; name: string; live: boolean };

/**
 * City picker in the header (our Select: a popover, a bottom sheet on phones). Cities with no places yet show
 * "Coming soon" and can't be chosen. Remembers the choice in a cookie and opens that city's page.
 */
export function CityPicker({
  cities,
  current,
  locale,
}: {
  cities: CityOption[];
  current: string;
  locale: Locale;
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const label = t(locale, "city.change");
  return (
    <Select
      locale={locale}
      label={label}
      ariaLabel={label}
      value={current}
      disabled={pending}
      testId="city-picker"
      oneLine
      onChange={(city) => {
        document.cookie = `nivasgo-city=${city}; path=/; max-age=31536000; samesite=lax`;
        start(() => router.push(`/places/${city}`));
      }}
      options={cities.map((c) => ({
        value: c.slug,
        label: c.name,
        disabled: !c.live,
        tag: c.live ? undefined : t(locale, "city.comingSoon"),
      }))}
      prefix={<Icon name="pin" size={16} className="shrink-0 max-[22.4rem]:hidden" />}
      className="h-11 rounded-chip border border-line bg-surface pl-2.5 pr-2 sm:pl-3.5 sm:pr-3 text-body font-medium text-ink hover:bg-surface-subtle"
    />
  );
}
