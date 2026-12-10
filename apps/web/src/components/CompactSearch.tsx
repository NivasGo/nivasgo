"use client";

import { formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { Icon } from "@/components/icons";
import { SearchBox } from "@/components/SearchBox";
import { BUDGETS, searchHref, type SearchQuery } from "@/lib/search";

/**
 * The compact search pill on the results page (part B): area · who · budget, with a search button. A new
 * search keeps the other filters (type, room, food, …) and starts at the first page.
 */
export function CompactSearch({
  query,
  locale,
  placeName,
}: {
  query: SearchQuery;
  locale: Locale;
  placeName: string | null;
}) {
  const router = useRouter();
  const id = useId();
  const [where, setWhere] = useState(placeName ?? query.q ?? "");
  const [who, setWho] = useState<string>(query.gender ?? "");
  const current = BUDGETS.findIndex(
    (b) =>
      (b.min ?? undefined) ===
        (query.rent_min_paise != null ? query.rent_min_paise / 100 : undefined) &&
      (b.max ?? undefined) ===
        (query.rent_max_paise != null ? query.rent_max_paise / 100 : undefined),
  );
  // A budget from the "More filters" sheet or a link (e.g. rent_max=9000) that is not one of the presets: shown as
  // its own option (value -2) so the field says what is applied, not "Any budget".
  const custom =
    current === -1 && (query.rent_min_paise != null || query.rent_max_paise != null)
      ? {
          min: query.rent_min_paise != null ? query.rent_min_paise / 100 : undefined,
          max: query.rent_max_paise != null ? query.rent_max_paise / 100 : undefined,
        }
      : null;
  const [budget, setBudget] = useState(custom ? -2 : current);
  const rupees = (r: number) => formatPaise(r * 100);
  const budgetLabel = (x: { min?: number; max?: number }) =>
    x.min && x.max
      ? t(locale, "budget.range", { min: rupees(x.min), max: rupees(x.max) })
      : x.max
        ? t(locale, "budget.under", { max: rupees(x.max) })
        : t(locale, "budget.over", { min: rupees(x.min ?? 0) });
  const b = BUDGETS[budget];
  const next = (): SearchQuery => ({
    ...query,
    cursor: undefined,
    gender: (who || undefined) as SearchQuery["gender"],
    ...(budget === -2
      ? {}
      : {
          rent_min_paise: b?.min !== undefined ? b.min * 100 : undefined,
          rent_max_paise: b?.max !== undefined ? b.max * 100 : undefined,
        }),
  });
  const field = "flex min-w-0 flex-col justify-center gap-0.5 px-4";
  const control =
    "w-full min-w-0 bg-transparent text-body text-ink outline-none placeholder:text-ink-subtle";
  return (
    <form
      role="search"
      onSubmit={(e) => {
        e.preventDefault();
        const typed = where.trim();
        const sameArea = typed === (placeName ?? query.q ?? "");
        // Same area: keep the place; new text: search it (the API resolves a typed area name).
        router.push(
          searchHref(
            sameArea
              ? next()
              : {
                  ...next(),
                  locality: undefined,
                  landmark: undefined,
                  lat: undefined,
                  lng: undefined,
                  q: typed || undefined,
                },
          ),
        );
      }}
      className="grid grid-cols-2 items-center gap-y-1 rounded-panel border border-line-input bg-surface p-1.5 md:flex md:rounded-chip"
    >
      <label
        htmlFor={`${id}-q`}
        className={`${field} col-span-2 min-h-11 md:min-w-[14rem] md:flex-[1.4]`}
      >
        <span className="text-label text-ink-muted">{t(locale, "home.search.where")}</span>
        <SearchBox
          city={query.city}
          locale={locale}
          initial={placeName ?? query.q ?? ""}
          bare={{
            id: `${id}-q`,
            value: where,
            onChange: setWhere,
            placeholder: t(locale, "home.search.wherePlaceholder"),
            className: control,
          }}
        />
      </label>
      <label
        htmlFor={`${id}-who`}
        className={`${field} min-h-11 md:flex-1 md:border-l md:border-line`}
      >
        <span className="text-label text-ink-muted">{t(locale, "home.search.who")}</span>
        <select
          id={`${id}-who`}
          value={who}
          onChange={(e) => setWho(e.target.value)}
          className={`${control} appearance-none`}
        >
          <option value="">{t(locale, "who.any")}</option>
          <option value="girls">{t(locale, "who.girls")}</option>
          <option value="boys">{t(locale, "who.boys")}</option>
          <option value="coed">{t(locale, "audience.coed")}</option>
        </select>
      </label>
      <label
        htmlFor={`${id}-budget`}
        className={`${field} min-h-11 border-l border-line md:flex-1`}
      >
        <span className="text-label text-ink-muted">{t(locale, "home.search.budget")}</span>
        <select
          id={`${id}-budget`}
          value={budget}
          onChange={(e) => setBudget(Number(e.target.value))}
          className={`${control} appearance-none`}
        >
          <option value={-1}>{t(locale, "budget.any")}</option>
          {custom && <option value={-2}>{budgetLabel(custom)}</option>}
          {BUDGETS.map((x, i) => (
            <option key={i} value={i}>
              {budgetLabel(x)}
            </option>
          ))}
        </select>
      </label>
      <button
        type="submit"
        aria-label={t(locale, "search")}
        className="col-span-2 mt-1 flex h-12 w-full shrink-0 items-center justify-center self-center rounded-chip bg-ink md:mt-0 md:size-12 md:w-auto text-surface hover:bg-ink-hover"
      >
        <Icon name="search" size={20} />
      </button>
    </form>
  );
}
