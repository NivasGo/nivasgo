"use client";

import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { Icon } from "@/components/icons";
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
 * The home search card (section 2): type tabs with icons (the selected one has ink text and a coral underline),
 * bordered fields (Where, Who's staying, Move in, Budget), the Search button, and "Popular:" quick links from
 * live data. Opens /search with those filters. Phones: the tabs are chips that wrap to a second row, fields and Search go full width.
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
  const control =
    "w-full min-w-0 bg-transparent text-value text-ink outline-none placeholder:text-ink-subtle";

  return (
    <div className="flex flex-col rounded-search bg-surface shadow-card">
      <ScrollFade
        role="radiogroup"
        aria-label={tr("home.search.kind")}
        className="flex flex-nowrap gap-2 border-b border-line p-3 md:gap-1 md:px-5 md:py-0"
      >
        {tabs.map((tab) => {
          const on = kind === tab.value;
          return (
            <button
              key={tab.value}
              type="button"
              role="radio"
              aria-checked={on}
              onClick={() => setKind(tab.value)}
              className={`flex min-h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-chip border px-3.5 font-semibold md:min-h-12 md:rounded-none md:border-0 md:border-b-[3px] md:px-3 ${
                on
                  ? "border-ink bg-ink text-surface md:border-accent md:bg-transparent md:text-ink"
                  : "border-line text-ink-muted hover:text-ink md:border-transparent"
              }`}
            >
              <Icon name={tab.value} size={18} />
              {tab.label}
            </button>
          );
        })}
      </ScrollFade>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="grid grid-cols-1 gap-3 p-4 md:grid-cols-2 md:p-5 lg:grid-cols-[1.7fr_1fr_1fr_1fr_auto]"
      >
        <Field label={tr("home.search.where")} htmlFor={`${id}-q`}>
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
        </Field>
        <Field label={tr("home.search.who")} htmlFor={`${id}-who`}>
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
        </Field>
        <Field label={tr("home.search.moveIn")} htmlFor={`${id}-move`}>
          <MoveInPicker
            locale={locale}
            id={`${id}-move`}
            value={moveIn}
            onChange={setMoveIn}
            placeholder={tr("home.search.anyTime")}
            className={control}
            floatingPicks
          />
        </Field>
        <Field label={tr("home.search.budget")} htmlFor={`${id}-budget`}>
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
        </Field>
        <button
          type="submit"
          className="flex min-h-14 items-center justify-center gap-2 rounded-control bg-ink px-6 font-semibold text-surface hover:bg-ink-hover md:col-span-2 lg:col-span-1"
        >
          <Icon name="search" size={18} />
          {tr("search")}
        </button>
      </form>
      {popular.length > 0 && (
        // One line that scrolls sideways on phones and tablets (wrapped 44px rows left big gaps), wrapping from lg up. No "·"
        // separators: a wrapped line left one dangling at the end.
        <p className="flex items-center gap-x-4 overflow-x-auto whitespace-nowrap border-t border-line px-4 py-1 text-small [mask-image:linear-gradient(to_right,black_85%,transparent)] [scrollbar-width:none] md:px-5 lg:flex-wrap lg:overflow-visible lg:whitespace-normal lg:[mask-image:none]">
          <span className="font-semibold text-ink-muted">{tr("home.popular")}</span>
          {popular.map((p) => (
            <Link
              key={p.href}
              href={p.href}
              className="inline-flex min-h-11 shrink-0 items-center text-ink underline-offset-4 hover:underline"
            >
              {p.label}
            </Link>
          ))}
        </p>
      )}
    </div>
  );
}

/** A bordered field box; the whole box is the label, so a tap anywhere focuses the control. */
function Field({
  label,
  htmlFor,
  children,
}: {
  label: string;
  htmlFor: string;
  children: ReactNode;
}) {
  return (
    <label
      htmlFor={htmlFor}
      className="flex min-h-14 min-w-0 cursor-pointer flex-col justify-center gap-0.5 rounded-control border border-line-input px-3.5 py-1.5 focus-within:border-ink"
    >
      <span className="text-label text-ink-muted">{label}</span>
      {children}
    </label>
  );
}
