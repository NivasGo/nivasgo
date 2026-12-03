"use client";

import { t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useTransition } from "react";
import { searchHref, type SearchQuery, type Sort } from "@/lib/search";

/** Sort select; "Distance" only when there is a point to measure from. */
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
  const anchored = !!(query.locality || query.landmark || query.lat != null);
  // Relevance, price, newest and top rated (and distance around a place).
  const sorts: Sort[] = [
    "relevance",
    "rent",
    "newest",
    "rating",
    ...(anchored ? (["distance"] as Sort[]) : []),
  ];
  const label = (s: Sort) => t(locale, s === "rent" ? "sort.price" : `sort.${s}`);
  return (
    <label className="flex items-center gap-2 text-small text-ink-muted">
      {t(locale, "sort.label")}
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
        className="h-11 rounded-control border border-line-input bg-surface px-2 text-ink md:h-[2.125rem]"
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
