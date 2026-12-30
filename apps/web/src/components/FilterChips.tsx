"use client";

import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { Icon } from "@/components/icons";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type ReactNode } from "react";
import { FilterChip } from "@/components/FilterChip";
import { ScrollFade } from "@/components/ScrollFade";
import { SheetHeader } from "@/components/ui/Overlay";
import { KINDS } from "@/lib/kinds";
import { BUDGETS, searchHref, type SearchQuery } from "@/lib/search";
import { MoveInPicker } from "@/components/MoveInPicker";

type Props = {
  query: SearchQuery;
  locale: Locale;
  near?: string;
  view?: "map";
  /** Secondary chips at the end of the row ("Sort", "More filters", "Show map"), in the same row. */
  trailing?: ReactNode;
};

type ChipDef = { id: string; label: string; count: number; content: ReactNode };

/**
 * The search filter chips: Type, Who, Budget, Room, Food and Move in, each opening a menu (a sheet from the bottom
 * on phones). A chip with something chosen is filled and counts it ("Budget · 1"). One row that scrolls sideways
 * with a fade on phones, wrapping from md up. Every choice starts again at the first page.
 */
export function FilterChips({ query, locale, near, view, trailing }: Props) {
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

  const chips: ChipDef[] = [
    {
      id: "type",
      label: tr("filters.type"),
      count: query.kind ? 1 : 0,
      content: (
        <>
          <Option href={href({ kind: undefined })} on={!query.kind}>
            {tr("chip.anyType")}
          </Option>
          {KINDS.map((k) => (
            <Option key={k} href={href({ kind: k })} on={query.kind === k}>
              {tr(`kind.${k}`)}
            </Option>
          ))}
        </>
      ),
    },
    {
      id: "who",
      label: tr("chip.who"),
      count: query.gender ? 1 : 0,
      content: (
        <>
          <Option href={href({ gender: undefined })} on={!query.gender}>
            {tr("who.any")}
          </Option>
          {(["girls", "boys", "coed"] as const).map((g) => (
            <Option key={g} href={href({ gender: g })} on={query.gender === g}>
              {tr(`audience.${g}`)}
            </Option>
          ))}
        </>
      ),
    },
    {
      id: "budget",
      label: tr("chip.budget"),
      count: query.rent_min_paise || query.rent_max_paise ? 1 : 0,
      content: (
        <>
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
        </>
      ),
    },
    {
      id: "room",
      label: tr("filters.room"),
      count: roomCount,
      content: (
        <>
          {[1, 2, 3, 4].map((n) => (
            <Option
              key={n}
              href={href({ sharing: toggleSharing(n) })}
              on={sharing.includes(n)}
              check
            >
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
        </>
      ),
    },
    {
      id: "food",
      label: tr("filters.food"),
      count: query.food || query.veg_only ? 1 : 0,
      content: (
        <>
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
        </>
      ),
    },
    {
      id: "move",
      label: tr("chip.moveIn"),
      count: query.move_in ? 1 : 0,
      content: (
        <MoveIn
          value={query.move_in ?? undefined}
          hrefFor={(d) => href({ move_in: d || undefined })}
          locale={locale}
        />
      ),
    },
  ];

  const [open, setOpen] = useState<{ id: string; left: number } | null>(null);
  const ref = useRef<HTMLDivElement>(null);
  const panelId = useId();
  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape" && !e.defaultPrevented // Esc in a calendar inside closes only the calendar
          : !ref.current?.contains(e.target as Node) &&
            !(e.target as Element | null)?.closest?.("[data-picker-panel]")
      )
        setOpen(null);
    };
    document.addEventListener("mousedown", close);
    document.addEventListener("keydown", close);
    return () => {
      document.removeEventListener("mousedown", close);
      document.removeEventListener("keydown", close);
    };
  }, [open]);
  const current = chips.find((c) => c.id === open?.id);

  return (
    <div ref={ref} role="group" aria-label={tr("chip.label")} className="relative min-w-0">
      <ScrollFade
        phoneOnly="md"
        className="flex flex-nowrap items-center gap-sp-sm md:flex-wrap [&>*]:shrink-0"
      >
        {chips.map((c) => (
          <FilterChip
            key={c.id}
            label={c.label}
            count={c.count}
            chevron
            expanded={open?.id === c.id}
            controls={panelId}
            onClick={(e) =>
              setOpen(open?.id === c.id ? null : { id: c.id, left: e.currentTarget.offsetLeft })
            }
          />
        ))}
        {trailing}
      </ScrollFade>
      {open && current && (
        <>
          <div aria-hidden="true" className="fixed inset-0 z-30 bg-overlay-mid md:hidden" />
          <div
            id={panelId}
            role="group"
            aria-label={current.label}
            style={{ ["--left" as string]: `${open.left}px` }}
            className="fixed inset-x-0 bottom-0 z-40 flex max-h-[75dvh] flex-col gap-1 overflow-y-auto rounded-t-panel bg-surface p-sp-md pb-sp-xl shadow-float md:absolute md:inset-x-auto md:bottom-auto md:left-[max(0rem,min(var(--left),calc(100%-15rem)))] md:top-full md:mt-2 md:w-max md:min-w-[15rem] md:max-w-[min(24rem,90vw)] md:rounded-card md:border md:border-line md:p-sp-sm md:pb-sp-sm"
            onClick={(e) => {
              if ((e.target as HTMLElement).closest("a")) setOpen(null);
            }}
          >
            <SheetHeader
              title={current.label}
              locale={locale}
              onClose={() => setOpen(null)}
              className="px-3 pb-1 md:hidden"
            />
            {current.content}
          </div>
        </>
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
  // Same rows as our dropdowns (ui/Select): the chosen one has the brand tint and a check mark; several-choice rows
  // keep a box on the left.
  return (
    <Link
      href={href}
      aria-current={on ? "true" : undefined}
      className={`flex min-h-12 items-center gap-3 rounded-control px-3 text-ink no-underline hover:text-ink ${
        on ? "bg-accent-tint font-semibold" : "hover:bg-surface-subtle"
      }`}
    >
      {check && (
        <span
          aria-hidden="true"
          className={`flex size-5 shrink-0 items-center justify-center rounded border ${
            on ? "border-ink bg-ink text-surface" : "border-line-input"
          }`}
        >
          {on && <Icon name="check" size={14} />}
        </span>
      )}
      <span className="min-w-0 flex-1">{children}</span>
      {on && !check && <Icon name="check" size={18} className="shrink-0 text-accent-text" />}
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
      <label className="field-box">
        <span className="field-label">{t(locale, "filters.moveIn")}</span>
        <MoveInPicker
          periods
          locale={locale}
          value={date}
          onChange={(v) => setDate(v)}
          className="field-control"
        />
      </label>
      <div className="flex gap-2">
        <button
          type="submit"
          className="flex min-h-11 flex-1 items-center justify-center rounded-chip bg-ink px-4 font-semibold text-surface"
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
