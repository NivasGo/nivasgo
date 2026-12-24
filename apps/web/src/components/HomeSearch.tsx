"use client";

import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState } from "react";
import { FilterChip } from "@/components/FilterChip";
import { Icon } from "@/components/icons";
import { SearchBar, SearchSegment } from "@/components/SearchBar";
import { MoveInPicker } from "@/components/MoveInPicker";
import { ScrollFade } from "@/components/ScrollFade";
import { PlacePicker, type PickerCity } from "@/components/PlacePicker";
import { KINDS, type Kind } from "@/lib/kinds";

const BUDGETS: { min?: number; max?: number }[] = [
  { max: 6000 },
  { min: 6000, max: 9000 },
  { min: 9000, max: 12000 },
  { min: 12000 },
];

export type PopularLink = { label: string; href: string };

/**
 * The home search card: type chips (the selected one filled), the unified SearchBar (Where, Who's staying,
 * Move in, Budget + Search) and "Popular:" quick links from live data. Opens /search with those filters. Phones:
 * the chips scroll sideways with a fade, the bar is one card of stacked rows with a full-width Search button.
 */
export function HomeSearch({
  city,
  cities,
  locale,
  popular,
}: {
  city: string;
  cities: PickerCity[];
  locale: Locale;
  popular: PopularLink[];
}) {
  const router = useRouter();
  const id = useId();
  const [kind, setKind] = useState<Kind | "all">("all");
  const [where, setWhere] = useState("");
  const [who, setWho] = useState<"" | "girls" | "boys">("");
  const [moveIn, setMoveIn] = useState("");
  const [budget, setBudget] = useState(-1);
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const rupees = (r: number) => formatPaise(r * 100);
  const budgetLabel = (x: { min?: number; max?: number }) =>
    x.min && x.max
      ? tr("budget.range", { min: rupees(x.min), max: rupees(x.max) })
      : x.max
        ? tr("budget.under", { max: rupees(x.max) })
        : tr("budget.over", { min: rupees(x.min ?? 0) });

  const filters = (): Record<string, string | undefined> => {
    const b = BUDGETS[budget];
    return {
      kind: kind !== "all" ? kind : undefined,
      gender: who || undefined,
      move_in: moveIn || undefined,
      rent_min: b?.min !== undefined ? String(b.min) : undefined,
      rent_max: b?.max !== undefined ? String(b.max) : undefined,
    };
  };
  const submit = () => {
    const p = new URLSearchParams({ city });
    if (where.trim()) p.set("q", where.trim().slice(0, 80));
    for (const [k, v] of Object.entries(filters())) if (v) p.set(k, v);
    router.push(`/search?${p.toString()}`);
  };

  const tabs: { value: Kind | "all"; label: string }[] = [
    { value: "all", label: tr("kinds.all") },
    ...KINDS.map((k) => ({ value: k, label: tr(`kind.${k}`) })),
  ];
  const control = "field-control";

  return (
    <div className="flex flex-col gap-sp-md rounded-panel bg-surface p-sp-md shadow-card md:p-sp-lg">
      <ScrollFade
        role="radiogroup"
        aria-label={tr("home.search.kind")}
        className="-mx-sp-md flex flex-nowrap gap-sp-sm px-sp-md md:mx-0 md:px-0"
      >
        {tabs.map((tab) => (
          <FilterChip
            key={tab.value}
            label={tab.label}
            selected={kind === tab.value}
            icon={<Icon name={tab.value} size={16} />}
            onClick={() => setKind(tab.value)}
            radio
          />
        ))}
      </ScrollFade>
      <SearchBar
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        searchLabel={tr("search")}
        columns="1.7fr 1fr 1fr 1fr"
      >
        <SearchSegment label={tr("home.search.where")} htmlFor={`${id}-q`}>
          <PlacePicker
            id={`${id}-q`}
            city={city}
            cities={cities}
            locale={locale}
            extra={filters()}
            value={where}
            onChange={setWhere}
            placeholder={tr("home.search.wherePlaceholder")}
            className={control}
          />
        </SearchSegment>
        <SearchSegment label={tr("home.search.who")} htmlFor={`${id}-who`}>
          <select
            id={`${id}-who`}
            value={who}
            onChange={(e) => setWho(e.target.value as typeof who)}
            className={`${control} appearance-none`}
          >
            <option value="">{tr("who.any")}</option>
            <option value="girls">{tr("who.girls")}</option>
            <option value="boys">{tr("who.boys")}</option>
          </select>
        </SearchSegment>
        <SearchSegment label={tr("home.search.moveIn")} htmlFor={`${id}-move`}>
          <MoveInPicker
            locale={locale}
            id={`${id}-move`}
            value={moveIn}
            onChange={setMoveIn}
            placeholder={tr("home.search.anyTime")}
            className={control}
            floatingPicks
          />
        </SearchSegment>
        <SearchSegment label={tr("home.search.budget")} htmlFor={`${id}-budget`}>
          <select
            id={`${id}-budget`}
            value={budget}
            onChange={(e) => setBudget(Number(e.target.value))}
            className={`${control} appearance-none`}
          >
            <option value={-1}>{tr("budget.any")}</option>
            {BUDGETS.map((x, i) => (
              <option key={i} value={i}>
                {budgetLabel(x)}
              </option>
            ))}
          </select>
        </SearchSegment>
      </SearchBar>
      {popular.length > 0 && (
        // One line that scrolls sideways on phones and tablets, wrapping from lg up (no dangling separators).
        <p className="flex items-center gap-x-sp-lg overflow-x-auto whitespace-nowrap text-small [mask-image:linear-gradient(to_right,black_85%,transparent)] [scrollbar-width:none] lg:flex-wrap lg:overflow-visible lg:whitespace-normal lg:[mask-image:none]">
          <span className="font-semibold text-ink-muted">{tr("home.popular")}</span>
          {popular.map((p) => (
            <Link
              key={p.href}
              href={p.href}
              className="relative inline-flex shrink-0 items-center text-ink underline-offset-4 before:absolute before:-inset-y-3 before:inset-x-0 before:content-[''] hover:underline"
            >
              {p.label}
            </Link>
          ))}
        </p>
      )}
    </div>
  );
}
