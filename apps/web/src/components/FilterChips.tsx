"use client";

import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { KINDS } from "@/lib/kinds";
import { BUDGETS, searchHref, type SearchQuery } from "@/lib/search";
import { DateField } from "@/components/DateField";

type Props = { query: SearchQuery; locale: Locale; near?: string; view?: "map" };

/**
 * The search filter chips (part B): Type, Who, Budget, Room, Food and Move in, each opening a small panel of
 * options. A chip with a value shows it and is filled ink. Every choice starts again at the first page.
 * "More filters" (the full form) and "Show map" sit next to them (SearchResults).
 */
export function FilterChips({ query, locale, near, view }: Props) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const href = (over: Partial<SearchQuery>) =>
    searchHref({ ...query, ...over, cursor: undefined, near, view });
  const rupees = (r: number) => formatPaise(r * 100);
  const budgetLabel = (x: { min?: number; max?: number }) =>
    x.min && x.max
      ? tr("budget.range", { min: rupees(x.min), max: rupees(x.max) })
      : x.max
        ? tr("budget.under", { max: rupees(x.max) })
        : tr("budget.over", { min: rupees(x.min ?? 0) });
  const currentBudget = BUDGETS.find(
    (b) =>
      (b.min ?? undefined) ===
        (query.rent_min_paise != null ? query.rent_min_paise / 100 : undefined) &&
      (b.max ?? undefined) ===
        (query.rent_max_paise != null ? query.rent_max_paise / 100 : undefined),
  );
  const sharing = query.sharing ?? [];
  const toggleSharing = (n: number) =>
    sharing.includes(n) ? sharing.filter((x) => x !== n) : [...sharing, n];
  const roomCount = sharing.length + (query.ac ? 1 : 0) + (query.attached_bath ? 1 : 0);

  return (
    <div
      role="group"
      aria-label={tr("chip.label")}
      className="flex gap-2 overflow-x-auto pb-1 pr-8 [scrollbar-width:none] md:flex-wrap md:overflow-visible md:pr-0 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] md:[mask-image:none]"
    >
      <Chip
        label={query.kind ? tr(`kind.${query.kind}`) : tr("filters.type")}
        active={!!query.kind}
      >
        <Option href={href({ kind: undefined })} on={!query.kind}>
          {tr("chip.anyType")}
        </Option>
        {KINDS.map((k) => (
          <Option key={k} href={href({ kind: k })} on={query.kind === k}>
            {tr(`kind.${k}`)}
          </Option>
        ))}
      </Chip>
      <Chip
        label={query.gender ? tr(`who.${query.gender}`) : tr("chip.who")}
        active={!!query.gender}
      >
        <Option href={href({ gender: undefined })} on={!query.gender}>
          {tr("who.any")}
        </Option>
        {(["girls", "boys", "coed"] as const).map((g) => (
          <Option key={g} href={href({ gender: g })} on={query.gender === g}>
            {tr(`audience.${g}`)}
          </Option>
        ))}
      </Chip>
      <Chip
        label={
          currentBudget
            ? budgetLabel(currentBudget)
            : query.rent_min_paise || query.rent_max_paise
              ? tr("filters.rent")
              : tr("chip.budget")
        }
        active={!!(query.rent_min_paise || query.rent_max_paise)}
      >
        <Option
          href={href({ rent_min_paise: undefined, rent_max_paise: undefined })}
          on={!query.rent_min_paise && !query.rent_max_paise}
        >
          {tr("chip.anyBudget")}
        </Option>
        {BUDGETS.map((b, i) => (
          <Option
            key={i}
            href={href({
              rent_min_paise: b.min !== undefined ? b.min * 100 : undefined,
              rent_max_paise: b.max !== undefined ? b.max * 100 : undefined,
            })}
            on={b === currentBudget}
          >
            {budgetLabel(b)}
          </Option>
        ))}
      </Chip>
      <Chip
        label={roomCount ? `${tr("filters.room")} · ${roomCount}` : tr("filters.room")}
        active={roomCount > 0}
      >
        {[1, 2, 3, 4].map((n) => (
          <Option key={n} href={href({ sharing: toggleSharing(n) })} on={sharing.includes(n)} check>
            {n === 1
              ? tr("sharing.single")
              : n === 4
                ? tr("sharing.fourPlus")
                : tr("sharing.n", { n })}
          </Option>
        ))}
        <Option href={href({ ac: !query.ac || undefined })} on={!!query.ac} check>
          {tr("room.ac")}
        </Option>
        <Option
          href={href({ attached_bath: !query.attached_bath || undefined })}
          on={!!query.attached_bath}
          check
        >
          {tr("room.attachedBath")}
        </Option>
      </Chip>
      <Chip
        label={
          query.veg_only
            ? tr("food.vegOnly")
            : query.food === "included"
              ? tr("food.included")
              : query.food === "not_included"
                ? tr("card.noFood")
                : tr("filters.food")
        }
        active={!!(query.food || query.veg_only)}
      >
        <Option
          href={href({ food: undefined, veg_only: undefined })}
          on={!query.food && !query.veg_only}
        >
          {tr("chip.anyFood")}
        </Option>
        <Option
          href={href({ food: "included", veg_only: undefined })}
          on={query.food === "included" && !query.veg_only}
        >
          {tr("food.included")}
        </Option>
        <Option href={href({ food: "included", veg_only: true })} on={!!query.veg_only}>
          {tr("food.vegOnly")}
        </Option>
        <Option
          href={href({ food: "not_included", veg_only: undefined })}
          on={query.food === "not_included"}
        >
          {tr("card.noFood")}
        </Option>
      </Chip>
      <Chip label={query.move_in ? query.move_in : tr("chip.moveIn")} active={!!query.move_in}>
        <MoveIn
          value={query.move_in ?? undefined}
          hrefFor={(d) => href({ move_in: d || undefined })}
          locale={locale}
        />
      </Chip>
    </div>
  );
}

/** A chip that opens a panel under it; Escape or a click outside closes it. */
function Chip({
  label,
  active,
  children,
}: {
  label: string;
  active: boolean;
  children: ReactNode;
}) {
  const [open, setOpen] = useState(false);
  const ref = useRef<HTMLDivElement>(null);
  const id = useId();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent ? e.key === "Escape" : !ref.current?.contains(e.target as Node)
      )
        setOpen(false);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  return (
    <div ref={ref} className="relative shrink-0">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className={`flex h-11 items-center gap-1.5 whitespace-nowrap rounded-chip border px-4 font-semibold ${
          active
            ? "border-ink bg-ink text-surface"
            : "border-line-input bg-surface text-ink hover:bg-surface-subtle"
        }`}
      >
        {label}
        <svg
          width="14"
          height="14"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="m6 9 6 6 6-6" />
        </svg>
      </button>
      {open && (
        <div
          id={id}
          className="fixed inset-x-4 z-40 mt-2 flex flex-col gap-1 rounded-card border border-line bg-surface p-2 shadow-float md:absolute md:inset-x-auto md:left-0 md:min-w-[15rem]"
          onClick={(e) => {
            if ((e.target as HTMLElement).closest("a")) setOpen(false);
          }}
        >
          {children}
        </div>
      )}
    </div>
  );
}

function Option({
  href,
  on,
  check = false,
  children,
}: {
  href: string;
  on: boolean;
  check?: boolean;
  children: ReactNode;
}) {
  return (
    <Link
      href={href}
      aria-current={on ? "true" : undefined}
      className={`flex min-h-11 items-center gap-2 rounded-control px-3 text-ink no-underline hover:bg-surface-subtle hover:text-ink ${
        on ? "font-semibold" : ""
      }`}
    >
      <span
        aria-hidden="true"
        className={`flex size-5 shrink-0 items-center justify-center border ${check ? "rounded" : "rounded-chip"} ${
          on ? "border-ink bg-ink text-surface" : "border-line-input"
        }`}
      >
        {on && (check ? "✓" : "•")}
      </span>
      {children}
    </Link>
  );
}

function MoveIn({
  value,
  hrefFor,
  locale,
}: {
  value?: string;
  hrefFor: (date: string) => string;
  locale: Locale;
}) {
  const router = useRouter();
  const [date, setDate] = useState(value ?? "");
  return (
    <form
      className="flex flex-col gap-2 p-1"
      onSubmit={(e) => {
        e.preventDefault();
        router.push(hrefFor(date));
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="text-label">{t(locale, "filters.moveIn")}</span>
        <DateField
          locale={locale}
          value={date}
          onChange={(v) => setDate(v)}
          className="min-h-11 rounded-control border border-line-input px-3"
        />
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          className="flex h-11 flex-1 items-center justify-center rounded-chip bg-ink px-4 font-semibold text-surface"
        >
          {t(locale, "chip.apply")}
        </button>
        {value && (
          <Link
            href={hrefFor("")}
            className="flex h-11 items-center rounded-chip border border-line-input px-4 text-ink no-underline"
          >
            {t(locale, "chip.anyTime")}
          </Link>
        )}
      </div>
    </form>
  );
}
