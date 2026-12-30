"use client";

import { t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { MoveInPicker } from "@/components/MoveInPicker";
import { SearchBar, SearchSegment } from "@/components/SearchBar";
import { SearchBox } from "@/components/SearchBox";
import { BudgetPicker, type Budget } from "@/components/ui/BudgetPicker";
import { Select } from "@/components/ui/Select";
import { searchHref, type SearchQuery } from "@/lib/search";

/**
 * The search bar on the results page (the same SearchBar as the home page): area · who · move-in · budget, with a search button. A new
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
  const [moveIn, setMoveIn] = useState(query.move_in ?? "");
  const applied: Budget =
    query.rent_min_paise != null || query.rent_max_paise != null
      ? {
          min: query.rent_min_paise != null ? query.rent_min_paise / 100 : undefined,
          max: query.rent_max_paise != null ? query.rent_max_paise / 100 : undefined,
        }
      : null;
  const [budget, setBudget] = useState<Budget>(applied);
  const next = (): SearchQuery => ({
    ...query,
    cursor: undefined,
    gender: (who || undefined) as SearchQuery["gender"],
    move_in: moveIn || undefined,
    rent_min_paise: budget?.min != null ? budget.min * 100 : undefined,
    rent_max_paise: budget?.max != null ? budget.max * 100 : undefined,
  });
  const control = "field-control";
  return (
    <SearchBar
      searchLabel={t(locale, "search")}
      columns="1.7fr 1fr 1fr 1fr"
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
    >
      <SearchSegment label={t(locale, "home.search.where")} htmlFor={`${id}-q`}>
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
      </SearchSegment>
      <SearchSegment label={t(locale, "home.search.who")} htmlFor={`${id}-who`}>
        <Select
          id={`${id}-who`}
          locale={locale}
          label={t(locale, "home.search.who")}
          value={who}
          onChange={setWho}
          options={[
            { value: "", label: t(locale, "who.any") },
            { value: "girls", label: t(locale, "who.girls") },
            { value: "boys", label: t(locale, "who.boys") },
            { value: "coed", label: t(locale, "audience.coed") },
          ]}
          className={`${control} w-full`}
        />
      </SearchSegment>
      <SearchSegment label={t(locale, "home.search.moveIn")} htmlFor={`${id}-move`}>
        <MoveInPicker
          periods
          ariaLabel={t(locale, "home.search.moveIn")}
          locale={locale}
          id={`${id}-move`}
          value={moveIn}
          onChange={setMoveIn}
          placeholder={t(locale, "home.search.anyTime")}
          className={control}
        />
      </SearchSegment>
      <SearchSegment label={t(locale, "home.search.budget")} htmlFor={`${id}-budget`}>
        <BudgetPicker
          id={`${id}-budget`}
          locale={locale}
          value={budget}
          onChange={setBudget}
          className={`${control} w-full`}
        />
      </SearchSegment>
    </SearchBar>
  );
}
