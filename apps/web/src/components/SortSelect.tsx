"use client";

import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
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
    <label className="filter-chip gap-sp-sm pr-sp-sm max-sm:shrink-0">
      <span className="sm:hidden">{t(locale, "sort.short")}:</span>
      <span className="max-sm:hidden">{t(locale, "sort.label")}:</span>
      <select
        value={query.sort ?? "relevance"}
        disabled={pending}
        aria-label={t(locale, "sort.label")}
        onChange={(e) =>
          start(() =>
            router.push(
              searchHref({ ...query, sort: e.target.value as Sort, cursor: undefined, near, view }),
            ),
          )
        }
        className="cursor-pointer bg-transparent font-semibold text-ink outline-none"
      >
        {sorts.map((s) => (
          <option key={s} value={s}>
            {label(s)}
          </option>
        ))}
      </select>
    </label>
  );
}
