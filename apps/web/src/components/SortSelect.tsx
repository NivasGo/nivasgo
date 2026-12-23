"use client";

import { t, type Locale } from "@nivasgo/i18n";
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
  const label = (s: Sort) => t(locale, s === "rent" ? "sort.price" : `sort.${s}`);
  return (
    <label className="flex items-center gap-2 text-small text-ink-muted max-sm:min-w-0 max-sm:flex-1">
      <span className="max-sm:sr-only">{t(locale, "sort.label")}</span>
      <select
        value={query.sort ?? "relevance"}
        disabled={pending}
        onChange={(e) =>
          start(() =>
            router.push(
              searchHref({ ...query, sort: e.target.value as Sort, cursor: undefined, near, view }),
            ),
          )
        }
        className="h-11 rounded-chip border border-line-input bg-surface px-2 text-ink max-sm:w-full max-sm:min-w-0 sm:px-3"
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
