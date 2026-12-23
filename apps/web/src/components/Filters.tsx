"use client";

import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition } from "react";
import { KINDS } from "@/lib/kinds";
import { AMENITY_FILTERS, searchHref, type SearchQuery } from "@/lib/search";
import { MoveInPicker } from "@/components/MoveInPicker";

type Props = {
  query: SearchQuery;
  locale: Locale;
  activeCount: number;
  near?: string;
  /** Button text ("More filters" on the results page); the count of active filters is added. */
  label?: string;
};

/**
 * Search filters. Desktop: a sidebar that applies each change at once. Phones: a "Filters · N"
 * button that opens the same form in a dialog, applied with "Show results". Every change starts
 * again at the first page.
 */
export function FiltersSidebar(props: Props) {
  return (
    <aside
      aria-label={t(props.locale, "filters.title")}
      className="hidden w-[15.5rem] shrink-0 self-start rounded-card border border-line bg-surface p-4 lg:block"
    >
      <FilterForm {...props} autoApply />
    </aside>
  );
}

export function FiltersButton(props: Props) {
  const dialog = useRef<HTMLDialogElement>(null);
  const { locale, activeCount, label } = props;
  return (
    <>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="flex h-11 shrink-0 items-center gap-2 whitespace-nowrap rounded-chip border border-line-input bg-surface px-4 font-semibold"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          aria-hidden="true"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
        >
          <path d="M4 6h16M7 12h10M10 18h4" />
        </svg>
        {label
          ? activeCount
            ? `${label} · ${activeCount}`
            : label
          : activeCount
            ? t(locale, "filters.count", { count: activeCount })
            : t(locale, "filters.title")}
      </button>
      <dialog
        ref={dialog}
        aria-label={t(locale, "filters.title")}
        className="m-0 mt-auto max-h-[90dvh] w-full max-w-none rounded-t-card bg-surface p-0 backdrop:bg-ink/40 sm:m-auto sm:max-w-md sm:rounded-card"
      >
        <div className="flex items-center justify-between border-b border-line p-4">
          <b className="text-body">{t(locale, "filters.title")}</b>
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label={t(locale, "filters.close")}
            className="flex size-11 items-center justify-center type-h3"
          >
            ×
          </button>
        </div>
        <div className="p-4">
          <FilterForm {...props} autoApply={false} onApplied={() => dialog.current?.close()} />
        </div>
      </dialog>
    </>
  );
}

const rupees = (paise: number | null | undefined) => (paise != null ? String(paise / 100) : "");

function FilterForm({
  query,
  locale,
  near,
  autoApply,
  onApplied,
}: Props & { autoApply: boolean; onApplied?: () => void }) {
  const router = useRouter();
  const id = useId();
  const [q, setQ] = useState<SearchQuery>(query);
  const [rentMin, setRentMin] = useState(rupees(query.rent_min_paise));
  const [rentMax, setRentMax] = useState(rupees(query.rent_max_paise));
  // The URL is the source of truth: when it changes (a filter applied, back/forward, "Clear"),
  // take its values, except rent the user is still typing (it differs from the last URL's rent).
  const [seen, setSeen] = useState(query);
  if (JSON.stringify(seen) !== JSON.stringify(query)) {
    setSeen(query);
    setQ(query);
    if (rentMin === rupees(seen.rent_min_paise)) setRentMin(rupees(query.rent_min_paise));
    if (rentMax === rupees(seen.rent_max_paise)) setRentMax(rupees(query.rent_max_paise));
  }
  const [rentError, setRentError] = useState(false);
  // In the phone sheet the button says how many places the chosen filters show ("Show 12 places").
  const [count, setCount] = useState<number | null>(null);
  useEffect(() => {
    if (autoApply) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const href = searchHref({ ...q, cursor: undefined, near });
        const r = await fetch(`/api/listings-count${href.slice(href.indexOf("?"))}`, {
          signal: controller.signal,
        });
        const data = (await r.json()) as { count: number | null };
        setCount(data.count);
      } catch {
        /* offline or aborted: the button keeps its plain label */
      }
    }, 250);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, autoApply, near]);
  const [pending, start] = useTransition();

  const apply = (next: SearchQuery) => {
    const min = rentMin.trim() === "" ? undefined : Number(rentMin);
    const max = rentMax.trim() === "" ? undefined : Number(rentMax);
    const bad =
      (min !== undefined && (!Number.isFinite(min) || min < 0)) ||
      (max !== undefined && (!Number.isFinite(max) || max <= 0)) ||
      (min !== undefined && max !== undefined && min >= max);
    setRentError(bad);
    if (bad) return;
    const final = {
      ...next,
      rent_min_paise: min !== undefined ? Math.round(min) * 100 : undefined,
      rent_max_paise: max !== undefined ? Math.round(max) * 100 : undefined,
      cursor: undefined,
    };
    start(() => router.push(searchHref({ ...final, near })));
    onApplied?.();
  };

  const change = (patch: Partial<SearchQuery>) => {
    const next = { ...q, ...patch };
    setQ(next);
    if (autoApply) apply(next);
  };
  const toggle = <T,>(list: T[] | undefined, v: T) =>
    list?.includes(v) ? list.filter((x) => x !== v) : [...(list ?? []), v];

  const box = "size-5 accent-ink";
  const row = "flex min-h-11 items-center gap-2 lg:min-h-8";
  const legend = "mb-1 font-semibold";

  return (
    <form
      className="flex flex-col gap-4 text-small"
      aria-busy={pending}
      onSubmit={(e) => {
        e.preventDefault();
        apply(q);
      }}
    >
      <div className="flex items-center justify-between">
        <b className="text-body">{t(locale, "filters.title")}</b>
        <a
          href={searchHref({
            city: query.city,
            locality: query.locality,
            landmark: query.landmark,
            lat: query.lat,
            lng: query.lng,
            near,
          })}
          className="flex min-h-11 items-center lg:min-h-0"
        >
          {t(locale, "filters.clear")}
        </a>
      </div>
      <label className="flex items-center justify-between gap-2">
        <span>
          <b className="font-semibold">{t(locale, "filters.verifiedOnly")}</b>
          <span className="block text-small text-ink-muted">
            {t(locale, "filters.verifiedHelp")}
          </span>
        </span>
        <input
          type="checkbox"
          className={box}
          checked={!!q.verified_only}
          onChange={(e) => change({ verified_only: e.target.checked || undefined })}
        />
      </label>
      <fieldset>
        <legend className={legend}>{t(locale, "filters.for")}</legend>
        {(["girls", "boys", "coed"] as const).map((g) => (
          <label key={g} className={row}>
            <input
              type="radio"
              name={`${id}-gender`}
              className={box}
              checked={q.gender === g}
              onChange={() => change({ gender: g })}
            />
            {t(locale, `gender.${g}`)}
          </label>
        ))}
        <label className={row}>
          <input
            type="radio"
            name={`${id}-gender`}
            className={box}
            checked={!q.gender}
            onChange={() => change({ gender: undefined })}
          />
          {t(locale, "audience.any")}
        </label>
      </fieldset>
      <fieldset>
        <legend className={legend}>{t(locale, "filters.type")}</legend>
        {KINDS.map((k) => (
          <label key={k} className={row}>
            <input
              type="radio"
              name={`${id}-kind`}
              className={box}
              checked={q.kind === k}
              onChange={() => change({ kind: k })}
            />
            {t(locale, `kind.${k}`)}
          </label>
        ))}
        <label className={row}>
          <input
            type="radio"
            name={`${id}-kind`}
            className={box}
            checked={!q.kind}
            onChange={() => change({ kind: undefined })}
          />
          {t(locale, "filters.anyType")}
        </label>
      </fieldset>
      <fieldset className="flex flex-col gap-2">
        <legend className={legend}>{t(locale, "filters.rent")}</legend>
        <div className="flex gap-2">
          <input
            aria-label={t(locale, "filters.rentMin")}
            placeholder={t(locale, "filters.rentMinShort")}
            inputMode="numeric"
            value={rentMin}
            onChange={(e) => setRentMin(e.target.value.replace(/[^\d]/g, ""))}
            onBlur={() => autoApply && apply(q)}
            aria-invalid={rentError}
            aria-describedby={rentError ? `${id}-rent` : undefined}
            className="h-11 w-1/2 rounded-control border border-line-input px-2 lg:h-[2.125rem]"
          />
          <input
            aria-label={t(locale, "filters.rentMax")}
            placeholder={t(locale, "filters.rentMaxShort")}
            inputMode="numeric"
            value={rentMax}
            onChange={(e) => setRentMax(e.target.value.replace(/[^\d]/g, ""))}
            onBlur={() => autoApply && apply(q)}
            aria-invalid={rentError}
            className="h-11 w-1/2 rounded-control border border-line-input px-2 lg:h-[2.125rem]"
          />
        </div>
        {rentError && (
          <p id={`${id}-rent`} role="alert" className="text-small text-danger">
            {t(locale, "filters.rentInvalid")}
          </p>
        )}
      </fieldset>
      <fieldset>
        <legend className={legend}>{t(locale, "filters.sharing")}</legend>
        {[1, 2, 3, 4].map((n) => (
          <label key={n} className={row}>
            <input
              type="checkbox"
              className={box}
              checked={!!q.sharing?.includes(n)}
              onChange={() => change({ sharing: toggle(q.sharing, n) })}
            />
            {n === 1
              ? t(locale, "sharing.single")
              : n === 4
                ? t(locale, "sharing.fourPlus")
                : t(locale, "sharing.n", { n })}
          </label>
        ))}
      </fieldset>
      <fieldset>
        <legend className={legend}>{t(locale, "filters.room")}</legend>
        <label className={row}>
          <input
            type="checkbox"
            className={box}
            checked={!!q.ac}
            onChange={(e) => change({ ac: e.target.checked || undefined })}
          />
          {t(locale, "room.ac")}
        </label>
        <label className={row}>
          <input
            type="checkbox"
            className={box}
            checked={!!q.attached_bath}
            onChange={(e) => change({ attached_bath: e.target.checked || undefined })}
          />
          {t(locale, "room.attachedBath")}
        </label>
      </fieldset>
      <fieldset>
        <legend className={legend}>{t(locale, "filters.food")}</legend>
        {(
          [
            ["included", "food.included"],
            ["not_included", "food.notNeeded"],
            [undefined, "food.any"],
          ] as const
        ).map(([v, k]) => (
          <label key={k} className={row}>
            <input
              type="radio"
              name={`${id}-food`}
              className={box}
              checked={q.food === v}
              onChange={() =>
                change({ food: v, veg_only: v === "not_included" ? undefined : q.veg_only })
              }
            />
            {t(locale, k)}
          </label>
        ))}
        <label className={row}>
          <input
            type="checkbox"
            className={box}
            checked={!!q.veg_only}
            disabled={q.food === "not_included"}
            onChange={(e) => change({ veg_only: e.target.checked || undefined })}
          />
          {t(locale, "food.vegOnly")}
        </label>
      </fieldset>
      <fieldset>
        <legend className={legend}>{t(locale, "filters.amenities")}</legend>
        {AMENITY_FILTERS.map((a) => (
          <label key={a} className={row}>
            <input
              type="checkbox"
              className={box}
              checked={!!q.amenities?.includes(a)}
              onChange={() =>
                change({ amenities: toggle(q.amenities, a) as SearchQuery["amenities"] })
              }
            />
            {t(locale, `amenity.${a}` as MessageKey)}
          </label>
        ))}
      </fieldset>
      <label className="flex flex-col gap-1.5">
        <b className="font-semibold">{t(locale, "filters.moveIn")}</b>
        <MoveInPicker
          locale={locale}
          value={q.move_in ?? ""}
          min={new Date().toISOString().slice(0, 10)}
          onChange={(v) => change({ move_in: v || undefined })}
          className="h-11 rounded-control border border-line-input px-2 lg:h-[2.125rem]"
        />
        <span className="text-small text-ink-muted">{t(locale, "filters.moveInHelp")}</span>
      </label>
      {!autoApply && (
        <button
          type="submit"
          className="h-11 rounded-chip bg-ink font-semibold text-surface hover:bg-ink-hover"
        >
          {count === null
            ? t(locale, "filters.apply")
            : count === 0
              ? t(locale, "filters.showNone")
              : count === 1
                ? t(locale, "filters.showOne")
                : t(locale, "filters.showN", { count })}
        </button>
      )}
    </form>
  );
}
