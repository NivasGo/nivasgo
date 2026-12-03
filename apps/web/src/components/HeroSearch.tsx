"use client";

import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState, type ReactNode } from "react";
import { SearchBox } from "@/components/SearchBox";
import { KINDS, type Kind } from "@/lib/kinds";

const BUDGETS: { min?: number; max?: number }[] = [
  { max: 6000 },
  { min: 6000, max: 9000 },
  { min: 9000, max: 12000 },
  { min: 12000 },
];

/**
 * Home hero search: type chips (All places · PG · Hostel · Co-living · Student housing) above a white
 * pill with Where · Who's staying · Move in · Budget and Search. Opens /search with those filters.
 * Phones (below 48rem): the chips scroll sideways; Where is full width, then Who · Move in · Budget in
 * one row, then a full-width Search button.
 */
export function HeroSearch({ city, locale }: { city: string; locale: Locale }) {
  const router = useRouter();
  const id = useId();
  const [kind, setKind] = useState<Kind | "all">("all");
  const [where, setWhere] = useState("");
  const [who, setWho] = useState<"" | "girls" | "boys">("");
  const [moveIn, setMoveIn] = useState("");
  const [dateInput, setDateInput] = useState(false);
  const [budget, setBudget] = useState(-1);
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);
  const rupees = (r: number) => formatPaise(r * 100);
  const budgetLabel = (x: { min?: number; max?: number }) =>
    x.min && x.max
      ? tr("budget.range", { min: rupees(x.min), max: rupees(x.max) })
      : x.max
        ? tr("budget.under", { max: rupees(x.max) })
        : tr("budget.over", { min: rupees(x.min ?? 0) });

  // The filters chosen next to "Where": also carried when a suggestion is picked.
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

  const chips: { value: Kind | "all"; label: string }[] = [
    { value: "all", label: tr("kinds.all") },
    ...KINDS.map((k) => ({ value: k, label: tr(`kind.${k}`) })),
  ];
  const control =
    "w-full bg-transparent text-body text-ink-muted outline-none placeholder:text-ink-muted";

  return (
    <div className="flex flex-col gap-4">
      <div
        role="radiogroup"
        aria-label={tr("home.search.kind")}
        className="-mx-4 flex gap-2 overflow-x-auto px-4 [scrollbar-width:none] md:mx-0 md:flex-wrap md:overflow-visible md:px-0"
      >
        {chips.map((c) => (
          <button
            key={c.value}
            type="button"
            role="radio"
            aria-checked={kind === c.value}
            onClick={() => setKind(c.value)}
            className={`flex h-11 shrink-0 items-center whitespace-nowrap rounded-chip border px-4 text-small font-semibold ${
              kind === c.value
                ? "border-surface bg-surface text-ink"
                : "border-on-ink-border bg-scrim text-surface hover:bg-overlay-strong"
            }`}
          >
            {c.label}
          </button>
        ))}
      </div>
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          submit();
        }}
        className="grid grid-cols-3 gap-x-3 gap-y-3 rounded-panel bg-surface p-4 shadow-float md:flex md:items-center md:gap-0 md:rounded-chip md:py-2 md:pl-7 md:pr-2"
      >
        <Field label={tr("home.search.where")} htmlFor={`${id}-q`} wide>
          <SearchBox
            city={city}
            locale={locale}
            extra={filters()}
            bare={{
              id: `${id}-q`,
              value: where,
              onChange: setWhere,
              placeholder: tr("home.search.wherePlaceholder"),
              className: control,
            }}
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
          <input
            id={`${id}-move`}
            type={dateInput || moveIn ? "date" : "text"}
            value={moveIn}
            onFocus={() => setDateInput(true)}
            onBlur={() => setDateInput(!!moveIn)}
            onChange={(e) => setMoveIn(e.target.value)}
            placeholder={tr("home.search.anyTime")}
            className={control}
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
          className="col-span-3 flex h-12 items-center justify-center gap-2 rounded-chip bg-ink px-7 font-semibold text-surface hover:bg-ink-hover md:ml-3 md:h-14"
        >
          {tr("search")}
        </button>
      </form>
    </div>
  );
}

function Field({
  label,
  htmlFor,
  wide = false,
  children,
}: {
  label: string;
  htmlFor: string;
  wide?: boolean;
  children: ReactNode;
}) {
  // The whole box is the label, so a tap anywhere in it (44px+) focuses the control.
  return (
    <label
      htmlFor={htmlFor}
      className={`flex min-h-11 min-w-0 cursor-pointer flex-col justify-center gap-0.5 md:border-l md:border-line md:px-5 md:first:border-l-0 md:first:pl-0 ${
        wide ? "col-span-3 md:flex-[1.6]" : "md:flex-1"
      }`}
    >
      <span className="truncate text-label text-ink">{label}</span>
      {children}
    </label>
  );
}
