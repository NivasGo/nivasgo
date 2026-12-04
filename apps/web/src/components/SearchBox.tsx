"use client";

import type { Place } from "@nivasgo/api-client";
import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type KeyboardEvent } from "react";

type NearbyLocality = { city: string; slug: string; lat: number; lng: number };

/** Nearest locality centre within 25 km (haversine), else null. */
function nearestLocality(all: NearbyLocality[], lat: number, lng: number): NearbyLocality | null {
  const rad = (d: number) => (d * Math.PI) / 180;
  let best: NearbyLocality | null = null;
  let bestKm = 25;
  for (const l of all) {
    const a =
      Math.sin(rad(l.lat - lat) / 2) ** 2 +
      Math.cos(rad(lat)) * Math.cos(rad(l.lat)) * Math.sin(rad(l.lng - lng) / 2) ** 2;
    const km = 12742 * Math.asin(Math.sqrt(a));
    if (km < bestKm) {
      bestKm = km;
      best = l;
    }
  }
  return best;
}

/**
 * Search input with suggestions (WAI-ARIA combobox): localities and landmarks open a search around
 * them, listing names open the listing, provider places are resolved to a point for one search.
 * Enter without a suggestion searches place names. `extra` carries filters chosen next to the box.
 */
export function SearchBox({
  city,
  locale,
  initial = "",
  extra = {},
  compact = false,
  bare,
}: {
  city: string;
  locale: Locale;
  initial?: string;
  extra?: Record<string, string | undefined>;
  compact?: boolean;
  /**
   * Inside another form (the home hero): just the input and its suggestions, the text kept by the
   * parent. Picking a suggestion opens it; Enter without one submits the parent form.
   */
  bare?: {
    id: string;
    value: string;
    onChange: (v: string) => void;
    placeholder: string;
    className: string;
  };
}) {
  const router = useRouter();
  const id = useId();
  const [own, setOwn] = useState(initial);
  const text = bare ? bare.value : own;
  const setText = bare ? bare.onChange : setOwn;
  const [items, setItems] = useState<Place[]>([]);
  const [open, setOpen] = useState(false);
  const [active, setActive] = useState(-1);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const timer = useRef<ReturnType<typeof setTimeout> | null>(null);

  useEffect(() => {
    if (timer.current) clearTimeout(timer.current);
    const q = text.trim();
    if (q.length < 2 || q === initial) return;
    const controller = new AbortController();
    timer.current = setTimeout(async () => {
      try {
        const r = await fetch(`/api/places?city=${city}&q=${encodeURIComponent(q)}`, {
          signal: controller.signal,
        });
        const data: unknown = await r.json();
        setItems(Array.isArray(data) ? (data as Place[]) : []);
        setOpen(true);
        setActive(-1);
      } catch {
        /* aborted or offline: keep typing works, Enter still searches */
      }
    }, 200);
    return () => controller.abort();
  }, [text, city, initial]);

  const params = (more: Record<string, string | number | undefined>) => {
    const u = new URLSearchParams();
    for (const [k, v] of Object.entries({ city, ...extra, ...more })) {
      if (v !== undefined && v !== "") u.set(k, String(v));
    }
    return u.toString();
  };

  const go = (place: Place | null) =>
    start(async () => {
      setOpen(false);
      setError(null);
      if (!place) {
        const q = text.trim();
        router.push(`/search?${params({ q: q || undefined })}`);
        return;
      }
      if (place.kind === "listing" && place.slug) router.push(`/listing/${place.slug}`);
      else if (place.kind === "locality" && place.slug)
        router.push(`/search?${params({ locality: place.slug })}`);
      else if (place.kind === "landmark" && place.slug)
        router.push(`/search?${params({ landmark: place.slug, near: place.name })}`);
      else {
        let point =
          place.lat != null && place.lng != null ? { lat: place.lat, lng: place.lng } : null;
        if (!point && place.ref) {
          const r = await fetch(`/api/places/resolve?ref=${encodeURIComponent(place.ref)}`);
          point = r.ok ? ((await r.json()) as { lat: number; lng: number }) : null;
        }
        if (!point) {
          setError(errorMessage(locale, "place_not_found"));
          return;
        }
        router.push(`/search?${params({ lat: point.lat, lng: point.lng, near: place.name })}`);
      }
    });

  const nearMe = () => {
    if (!navigator.geolocation) {
      setError(t(locale, "search.locationDenied"));
      return;
    }
    setError(t(locale, "search.locating"));
    navigator.geolocation.getCurrentPosition(
      async (pos) => {
        // Privacy: the device location never leaves the browser. We pick the nearest public
        // locality centre here and search around that locality.
        const r = await fetch("/api/localities").catch(() => null);
        const all = r?.ok ? ((await r.json()) as NearbyLocality[]) : [];
        const nearest = nearestLocality(all, pos.coords.latitude, pos.coords.longitude);
        if (!nearest) {
          setError(t(locale, "search.locationDenied"));
          return;
        }
        setError(null);
        document.cookie = `nivasgo-city=${nearest.city}; path=/; max-age=31536000; samesite=lax`;
        router.push(
          `/search?${new URLSearchParams({ city: nearest.city, locality: nearest.slug, sort: "distance" })}`,
        );
      },
      () => setError(t(locale, "search.locationDenied")),
      { timeout: 8000, maximumAge: 300_000 },
    );
  };

  const listId = `${id}-list`;
  const suggestions = (
    <>
      {open && text.trim().length >= 2 && (
        <ul
          id={listId}
          role="listbox"
          aria-label={t(locale, "search.suggestions")}
          className="absolute left-0 right-0 top-full z-30 mt-1 max-h-80 overflow-auto rounded-card border border-line bg-surface py-1 shadow-float"
        >
          {items.length === 0 ? (
            <li className="px-3 py-2 text-small text-ink-muted">
              {t(locale, "search.noSuggestions")}
            </li>
          ) : (
            items.map((p, i) => (
              <li
                key={`${p.kind}-${p.slug ?? p.ref ?? i}`}
                id={`${id}-opt-${i}`}
                role="option"
                aria-selected={i === active}
                onMouseDown={(e) => {
                  e.preventDefault();
                  go(p);
                }}
                className={`flex min-h-11 cursor-pointer items-center justify-between gap-3 px-3 ${
                  i === active ? "bg-surface-subtle" : ""
                }`}
              >
                <span className="min-w-0">
                  <span className="block truncate">
                    {locale === "te" && p.name_te ? p.name_te : p.name}
                  </span>
                  {p.secondary && (
                    <span className="block truncate text-small text-ink-muted">{p.secondary}</span>
                  )}
                </span>
                <span className="shrink-0 text-small text-ink-muted">
                  {t(locale, `place.${p.kind}` as MessageKey)}
                </span>
              </li>
            ))
          )}
        </ul>
      )}
    </>
  );
  const keys = (e: KeyboardEvent<HTMLInputElement>) => {
    if (e.key === "ArrowDown") {
      e.preventDefault();
      setOpen(true);
      setActive((a) => Math.min(items.length - 1, a + 1));
    } else if (e.key === "ArrowUp") {
      e.preventDefault();
      setActive((a) => Math.max(-1, a - 1));
    } else if (e.key === "Escape") setOpen(false);
    else if (e.key === "Enter" && bare && open && active >= 0 && items[active]) {
      e.preventDefault();
      go(items[active] ?? null);
    }
  };

  if (bare) {
    return (
      <div className="relative">
        <input
          id={bare.id}
          type="text"
          role="combobox"
          aria-expanded={open && items.length > 0}
          aria-controls={listId}
          aria-autocomplete="list"
          aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
          value={text}
          placeholder={bare.placeholder}
          onChange={(e) => {
            setText(e.target.value);
            if (e.target.value.trim().length < 2) setItems([]);
          }}
          onFocus={() => items.length && setOpen(true)}
          onBlur={() => setTimeout(() => setOpen(false), 150)}
          onKeyDown={keys}
          className={bare.className}
          maxLength={80}
        />
        {suggestions}
      </div>
    );
  }

  return (
    <div className="relative flex min-w-0 flex-1 flex-col">
      <form
        role="search"
        onSubmit={(e) => {
          e.preventDefault();
          go(active >= 0 ? (items[active] ?? null) : null);
        }}
        className="flex min-w-0 flex-1 items-center gap-2"
      >
        <label
          className={`flex min-w-0 flex-1 items-center gap-2 ${compact ? "h-10" : "h-11"} px-3`}
        >
          <svg
            width="16"
            height="16"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            className="text-ink-muted"
            strokeWidth="2"
          >
            <circle cx="11" cy="11" r="7" />
            <path d="m20 20-3.5-3.5" />
          </svg>
          <span className="sr-only">{t(locale, "search.box")}</span>
          <input
            type="text"
            role="combobox"
            aria-expanded={open && items.length > 0}
            aria-controls={listId}
            aria-autocomplete="list"
            aria-activedescendant={active >= 0 ? `${id}-opt-${active}` : undefined}
            value={text}
            placeholder={compact ? t(locale, "search.box") : t(locale, "search.boxHint")}
            onChange={(e) => {
              setText(e.target.value);
              if (e.target.value.trim().length < 2) setItems([]);
            }}
            onFocus={() => items.length && setOpen(true)}
            onBlur={() => setTimeout(() => setOpen(false), 150)}
            onKeyDown={keys}
            className="min-w-0 flex-1 border-0 bg-transparent text-body outline-none"
            maxLength={80}
          />
        </label>
        {!compact && (
          <button
            type="button"
            onClick={nearMe}
            className="hidden h-11 shrink-0 items-center rounded-control px-3 text-ink sm:flex"
          >
            {t(locale, "search.nearMe")}
          </button>
        )}
        <button
          type="submit"
          disabled={pending}
          className={`shrink-0 rounded-control bg-ink font-semibold text-surface disabled:opacity-60 ${
            compact ? "h-10 px-4" : "h-11 px-7 text-body"
          }`}
        >
          {t(locale, "search")}
        </button>
      </form>
      {suggestions}
      {error && (
        <p role="status" className="mt-1 px-3 text-small text-ink-muted">
          {error}
        </p>
      )}
    </div>
  );
}
