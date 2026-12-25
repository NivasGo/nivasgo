"use client";

import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { Select } from "@/components/ui/Select";
import { hasDistanceFrom, searchHref, type SearchQuery, type Sort } from "@/lib/search";

/** Sort: Recommended, Price low–high, Distance (only with a place to measure from), Newest. */
export function SortSelect({
  query,
  locale,
  near,
  view,
}: {
  query: SearchQuery;
  locale: Locale;
  near?: string;
  view?: "map";
}) {
  const router = useRouter();
  const [pending, start] = useTransition();
  const anchored =
    !!(query.locality || query.landmark || query.lat != null) || hasDistanceFrom(query);
  const sorts: Sort[] = [
    "relevance",
    "rent",
    ...(anchored ? (["distance"] as Sort[]) : []),
    "newest",
    // "Top rated" is not offered, but a link that already sorts by rating keeps showing it.
    ...(query.sort === "rating" ? (["rating"] as Sort[]) : []),
  ];
  const label = (s: Sort) => t(locale, `sort.chip.${s}` as MessageKey);
  return (
    <Select
      locale={locale}
      label={t(locale, "sort.label")}
      ariaLabel={t(locale, "sort.label")}
      value={query.sort ?? "relevance"}
      disabled={pending}
      onChange={(v) =>
        start(() =>
          router.push(searchHref({ ...query, sort: v as Sort, cursor: undefined, near, view })),
        )
      }
      options={sorts.map((s) => ({ value: s, label: label(s) }))}
      prefix={
        <span className="shrink-0 font-normal">
          <span className="sm:hidden">{t(locale, "sort.short")}:</span>
          <span className="max-sm:hidden">{t(locale, "sort.label")}:</span>
        </span>
      }
      className="filter-chip gap-sp-sm pr-sp-sm font-semibold"
      wrapperClassName="relative inline-grid max-sm:shrink-0"
    />
  );
}
