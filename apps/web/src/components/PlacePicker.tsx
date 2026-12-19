"use client";

import type { Place } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type KeyboardEvent, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { PlaceRow, isSpot } from "@/components/PlaceRow";
import { openNearMe, openPlace } from "@/lib/place-nav";

export type PickerCity = { slug: string; name: string; name_te: string };

const RECENT_KEY = "nivasgo-recent-places";
const phoneWidth = () => window.matchMedia("(max-width: 47.99rem)").matches;

function readRecent(): Place[] {
  try {
    const v: unknown = JSON.parse(localStorage.getItem(RECENT_KEY) ?? "[]");
    return Array.isArray(v) ? (v as Place[]).slice(0, 3) : [];
  } catch {
    return [];
  }
}

/** Remembers the last few areas and landmarks picked, on this device only (no listings, no provider places). */
function remember(p: Place) {
  if (p.kind !== "locality" && p.kind !== "landmark") return;
  try {
    const keep = readRecent().filter((r) => !(r.kind === p.kind && r.slug === p.slug));
    localStorage.setItem(RECENT_KEY, JSON.stringify([p, ...keep].slice(0, 5)));
  } catch {
    /* private mode: no recents */
  }
}

/**
 * The "Where" field of the home search (approved canvas 2026-12-19). Typing opens suggestions under the field
 * (laptop) or a full screen (phones): city tabs, areas first and then colleges, offices and metro, each with its
 * type and count of places. Empty, it offers Near me, Recent and Popular in the city. Picking a suggestion opens it;
 * Enter without one submits the parent form. `extra` carries the filters chosen next to the field.
 */
export function PlacePicker({
  id,
  city,
  cities,
  locale,
  extra = {},
  value,
  onChange,
  placeholder,
  className,
}: {
  id: string;
  city: string;
  cities: PickerCity[];
  locale: Locale;
  extra?: Record<string, string | undefined>;
  value: string;
  onChange: (v: string) => void;
  placeholder: string;
  className: string;
}) {
  const router = useRouter();
  const uid = useId();
  const input = useRef<HTMLInputElement>(null);
  const [now, setNow] = useState(city);
  const [items, setItems] = useState<Place[]>([]);
  const [popular, setPopular] = useState<Place[]>([]);
  const [recent, setRecent] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [sheet, setSheet] = useState(false);
  const [active, setActive] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const q = value.trim();
  const typing = q.length >= 2;
  const cityName = (c: PickerCity) => (locale === "te" ? c.name_te : c.name);

  // Suggestions for the typed text in the chosen city.
  useEffect(() => {
    if (!typing) return;
    const controller = new AbortController();
    const timer = setTimeout(async () => {
      try {
        const r = await fetch(`/api/places?city=${now}&q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        const data: unknown = await r.json();
        setItems(Array.isArray(data) ? (data as Place[]) : []);
        setActive(-1);
      } catch {
        /* aborted or offline: typing still works, Enter still searches */
      }
    }, 200);
    return () => {
      clearTimeout(timer);
      controller.abort();
    };
  }, [q, typing, now]);

  // Popular in the chosen city, once the field is used.
  useEffect(() => {
    if (!open && !sheet) return;
    const controller = new AbortController();
    fetch(`/api/popular?city=${now}`, { signal: controller.signal })
      .then((r) => r.json())
      .then((d: unknown) => setPopular(Array.isArray(d) ? (d as Place[]) : []))
      .catch(() => {});
    return () => controller.abort();
  }, [open, sheet, now]);

  useEffect(() => {
    if (!sheet) return;
    document.body.style.overflow = "hidden";
    return () => {
      document.body.style.overflow = "";
    };
  }, [sheet]);

  const options: Place[] = typing ? items : [...recent, ...popular];
  const shown = typing ? items : [];

  const pick = async (p: Place) => {
    remember(p);
    setOpen(false);
    setError(null);
    const e = await openPlace(router, p, { city: now, extra, locale });
    if (e) setError(e);
    else setSheet(false);
  };
  const nearMe = async () => {
    setError(t(locale, "search.locating"));
    setError(await openNearMe(router, locale));
  };

  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(options.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === "Escape") {
      setOpen(false);
      setSheet(false);
    } else if (e.key === "Enter" && (open || sheet) && active >= 0 && options[active]) {
      e.preventDefault();
      void pick(options[active]);
    } else if (e.key === "Enter" && sheet) {
      // No suggestion chosen: search the text in the home search form behind.
      e.preventDefault();
      setSheet(false);
      input.current?.form?.requestSubmit();
    }
  };

  const tabs = (
    <div role="tablist" aria-label={t(locale, "where.city")} className="flex flex-wrap gap-2">
      {cities.map((c) => (
        <button
          key={c.slug}
          type="button"
          role="tab"
          aria-selected={c.slug === now}
          onClick={() => {
            setNow(c.slug);
            setItems([]);
            setPopular([]);
          }}
          className={`min-h-11 rounded-chip px-4 font-semibold ${
            c.slug === now
              ? "bg-ink text-surface"
              : "border border-line text-ink hover:bg-surface-subtle"
          }`}
        >
          {cityName(c)}
        </button>
      ))}
    </div>
  );

  const group = (label: ReactNode) => (
    <li
      role="presentation"
      className="px-4 pb-1 pt-3 text-label uppercase tracking-wide text-ink-muted"
    >
      {label}
    </li>
  );

  /** The rows: typed suggestions (areas, then a heading, then colleges, offices and metro), or Recent + Popular. */
  const rows = (phone: boolean) => {
    const row = (p: Place, i: number) => (
      <PlaceRow
        key={`${p.kind}-${p.slug ?? p.ref ?? i}-${i}`}
        id={phone ? undefined : `${uid}-o${i}`}
        place={p}
        locale={locale}
        q={typing ? q : ""}
        active={!phone && i === active}
        onPick={(x) => void pick(x)}
      />
    );
    if (typing) {
      if (shown.length === 0)
        return (
          <li role="presentation" className="px-4 py-3 text-ink-muted">
            {t(locale, "search.noSuggestions")}
          </li>
        );
      const firstSpot = shown.findIndex(isSpot);
      return shown.map((p, i) => (
        <span key={`${p.kind}-${p.slug ?? p.ref ?? i}-${i}`} className="contents">
          {i === firstSpot && group(t(locale, "where.group"))}
          {row(p, i)}
        </span>
      ));
    }
    const cityLabel = cityName(
      cities.find((c) => c.slug === now) ?? { slug: now, name: now, name_te: now },
    );
    return (
      <>
        {recent.length > 0 && group(t(locale, "where.recent"))}
        {recent.map((p, i) => row(p, i))}
        {popular.length > 0 && group(t(locale, "where.popular", { city: cityLabel }))}
        {popular.map((p, i) => row(p, recent.length + i))}
      </>
    );
  };

  const nearButton = (phone: boolean) =>
    phone ? (
      <button
        type="button"
        onClick={() => void nearMe()}
        className="flex min-h-14 w-full items-center gap-3 rounded-control border border-line px-4 text-left"
      >
        <svg
          width="20"
          height="20"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
          className="shrink-0 text-accent-text"
        >
          <circle cx="12" cy="12" r="3" />
          <circle cx="12" cy="12" r="8" />
          <path d="M12 1v3M12 20v3M1 12h3M20 12h3" />
        </svg>
        <span className="flex flex-col">
          <span className="font-semibold">{t(locale, "where.nearMe")}</span>
          <span className="text-small text-ink-muted">{t(locale, "where.nearMeText")}</span>
        </span>
      </button>
    ) : (
      <button
        type="button"
        onClick={() => void nearMe()}
        className="flex min-h-11 items-center gap-2 px-2 font-semibold text-accent-text"
      >
        <svg
          width="16"
          height="16"
          viewBox="0 0 24 24"
          fill="none"
          stroke="currentColor"
          strokeWidth="2"
          aria-hidden="true"
        >
          <circle cx="12" cy="12" r="3" />
          <path d="M12 2v3M12 19v3M2 12h3M19 12h3" />
        </svg>
        {t(locale, "search.nearMe")}
      </button>
    );

  const listId = `${uid}-list`;
  return (
    <div className="relative">
      <input
        ref={input}
        id={id}
        type="text"
        role="combobox"
        aria-expanded={open}
        aria-controls={listId}
        aria-autocomplete="list"
        aria-activedescendant={active >= 0 && !sheet ? `${uid}-o${active}` : undefined}
        autoComplete="off"
        value={value}
        placeholder={placeholder}
        onChange={(e) => {
          onChange(e.target.value);
          if (e.target.value.trim().length < 2) setItems([]);
        }}
        onFocus={() => {
          setRecent(readRecent());
          if (phoneWidth()) {
            input.current?.blur();
            setSheet(true);
          } else setOpen(true);
        }}
        onBlur={() => setOpen(false)}
        onKeyDown={keys}
        className={className}
        maxLength={80}
      />
      {open && !sheet && (
        <div
          data-testid="where-dropdown"
          onMouseDown={(e) => e.preventDefault()}
          className="absolute left-0 top-full z-30 mt-3 flex w-[min(40rem,calc(100vw-2rem))] flex-col rounded-card border border-line bg-surface shadow-float"
        >
          <div className="flex flex-wrap items-center justify-between gap-2 border-b border-line p-3">
            {tabs}
            {nearButton(false)}
          </div>
          <ul
            id={listId}
            role="listbox"
            aria-label={t(locale, "search.suggestions")}
            className="max-h-[22rem] overflow-y-auto py-1"
          >
            {rows(false)}
          </ul>
        </div>
      )}
      {error && (
        <p role="status" className="mt-1 text-small text-ink-muted">
          {error}
        </p>
      )}
      {sheet &&
        createPortal(
          <div
            role="dialog"
            aria-modal="true"
            aria-label={t(locale, "home.search.where")}
            data-testid="where-sheet"
            className="fixed inset-0 z-50 flex flex-col bg-surface"
          >
            <div className="flex items-center gap-2 border-b border-line p-3">
              <button
                type="button"
                aria-label={t(locale, "where.back")}
                onClick={() => setSheet(false)}
                className="flex size-11 shrink-0 items-center justify-center rounded-chip"
              >
                <svg
                  width="22"
                  height="22"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                >
                  <path d="M15 5l-7 7 7 7" />
                </svg>
              </button>
              <div className="flex h-12 min-w-0 flex-1 items-center gap-2 rounded-control border border-line-input px-3">
                <svg
                  width="18"
                  height="18"
                  viewBox="0 0 24 24"
                  fill="none"
                  stroke="currentColor"
                  strokeWidth="2"
                  aria-hidden="true"
                  className="shrink-0 text-ink-subtle"
                >
                  <circle cx="11" cy="11" r="7" />
                  <path d="M20 20l-3.5-3.5" />
                </svg>
                <input
                  type="text"
                  autoFocus
                  autoComplete="off"
                  aria-label={t(locale, "home.search.where")}
                  data-testid="where-sheet-input"
                  value={value}
                  placeholder={placeholder}
                  maxLength={80}
                  onChange={(e) => onChange(e.target.value)}
                  onKeyDown={keys}
                  className="min-w-0 flex-1 bg-transparent text-body text-ink outline-none placeholder:text-ink-subtle"
                />
              </div>
            </div>
            <div className="flex flex-1 flex-col gap-4 overflow-y-auto p-4">
              <div className="flex flex-col gap-2">
                <p className="text-label text-ink-muted">{t(locale, "where.city")}</p>
                {tabs}
              </div>
              {nearButton(true)}
              <ul role="listbox" aria-label={t(locale, "search.suggestions")} className="-mx-4">
                {rows(true)}
              </ul>
              {error && (
                <p role="status" className="text-small text-ink-muted">
                  {error}
                </p>
              )}
            </div>
          </div>,
          document.body,
        )}
    </div>
  );
}
