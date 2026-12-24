"use client";

import type { SavedPlace } from "@nivasgo/api-client";
import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, useTransition, type ReactNode } from "react";
import { createPortal } from "react-dom";
import { Chevron } from "@/components/FilterChip";
import { removeSavedPlace, saveDistancePlace } from "@/app/search/actions";
import { Icon } from "@/components/icons";
import { locateNearestLocality } from "@/lib/nearest-locality";
import { searchHref, type SearchQuery } from "@/lib/search";

type Place = {
  kind: "locality" | "landmark" | "listing" | "place";
  slug: string | null;
  name: string;
  name_te: string | null;
  secondary: string | null;
  ref: string | null;
  lat: number | null;
  lng: number | null;
};

/**
 * "Distance from: Add your office or college" (part B). The person types an office, college or area (the same
 * place search as the home page); a locality or landmark is sent by its slug, a provider place as a point
 * rounded to 3 decimals (~100 m) with its name. Results then show "X km from <place>" and sort by distance.
 * Nothing about it is stored on the server, unless a logged-in person saves it (part A2: up to 5 places, listed
 * here as "Your places"). `saved` is null for visitors.
 * "Use my location" asks the browser for the position only when tapped, picks the nearest public locality centre
 * in this city on the device, and measures from that locality: the position itself never leaves the browser.
 * There is no map and no pin.
 */
export function DistanceFrom({
  query,
  locale,
  near,
  fromName,
  saved = null,
}: {
  query: SearchQuery;
  locale: Locale;
  near?: string;
  fromName: string | null;
  saved?: SavedPlace[] | null;
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
  const panel = useRef<HTMLDivElement>(null);
  const [pending, start] = useTransition();
  const [error, setError] = useState<string | null>(null);
  const cleared = searchHref({
    ...query,
    from_locality: undefined,
    from_landmark: undefined,
    from_lat: undefined,
    from_lng: undefined,
    from_name: undefined,
    sort: query.sort === "distance" ? undefined : query.sort,
    cursor: undefined,
    near,
  });

  useEffect(() => {
    if (q.trim().length < 2) return;
    const ctl = new AbortController();
    const timer = setTimeout(async () => {
      const r = await fetch(`/api/places?city=${query.city}&q=${encodeURIComponent(q.trim())}`, {
        signal: ctl.signal,
      }).catch(() => null);
      const all = r?.ok ? ((await r.json()) as Place[]) : [];
      setPlaces(all.filter((p) => p.kind !== "listing").slice(0, 6));
    }, 200);
    return () => {
      clearTimeout(timer);
      ctl.abort();
    };
  }, [q, query.city]);

  useEffect(() => {
    if (!open) return;
    const close = (e: MouseEvent | KeyboardEvent) => {
      if (
        e instanceof KeyboardEvent
          ? e.key === "Escape"
          : !box.current?.contains(e.target as Node) && !panel.current?.contains(e.target as Node)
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

  const choose = async (p: Place) => {
    if (p.kind === "locality" && p.slug)
      return router.push(searchHref({ ...base, from_locality: p.slug }));
    if (p.kind === "landmark" && p.slug)
      return router.push(searchHref({ ...base, from_landmark: p.slug }));
    let point = p.lat != null && p.lng != null ? { lat: p.lat, lng: p.lng } : null;
    if (!point && p.ref) {
      const r = await fetch(`/api/places/resolve?ref=${encodeURIComponent(p.ref)}`).catch(
        () => null,
      );
      point = r?.ok ? ((await r.json()) as { lat: number; lng: number }) : null;
    }
    if (!point) return;
    const round = (n: number) => Math.round(n * 1000) / 1000;
    router.push(
      searchHref({
        ...base,
        from_lat: round(point.lat),
        from_lng: round(point.lng),
        from_name: p.name,
      }),
    );
  };

  const base = {
    ...query,
    from_locality: undefined,
    from_landmark: undefined,
    from_lat: undefined,
    from_lng: undefined,
    from_name: undefined,
    sort: "distance" as const,
    cursor: undefined,
    near,
  };
  const savedHref = (p: SavedPlace) =>
    p.kind === "locality"
      ? searchHref({ ...base, from_locality: p.locality_slug ?? undefined })
      : p.kind === "landmark"
        ? searchHref({ ...base, from_landmark: p.landmark_slug ?? undefined })
        : searchHref({
            ...base,
            from_lat: p.lat ?? undefined,
            from_lng: p.lng ?? undefined,
            from_name: p.label,
          });
  const isCurrent = (p: SavedPlace) =>
    p.kind === "locality"
      ? p.locality_slug === query.from_locality
      : p.kind === "landmark"
        ? p.landmark_slug === query.from_landmark
        : p.lat === query.from_lat && p.lng === query.from_lng;
  const alreadySaved = saved?.some(isCurrent) ?? false;

  const [locating, setLocating] = useState(false);
  const [pos, setPos] = useState<{ top: number; left: number } | undefined>();
  const locateMe = async () => {
    setError(null);
    setLocating(true);
    const nearest = await locateNearestLocality(query.city);
    setLocating(false);
    if (!nearest) return setError(t(locale, "distFrom.locationUnavailable"));
    router.push(searchHref({ ...base, from_locality: nearest.slug }));
  };

  const saveCurrent = () =>
    start(async () => {
      setError(null);
      const r = await saveDistancePlace({
        city: query.city,
        label: fromName ?? "",
        locality: query.from_locality ?? undefined,
        landmark: query.from_landmark ?? undefined,
        lat: query.from_lat ?? undefined,
        lng: query.from_lng ?? undefined,
      });
      if (r.ok) router.refresh();
      else setError(errorMessage(locale, r.code));
    });
  const remove = (id: string) =>
    start(async () => {
      setError(null);
      const r = await removeSavedPlace(id);
      if (r.ok) router.refresh();
      else setError(errorMessage(locale, r.code));
    });

  // The panel is drawn outside the chip row (its fade mask and sideways scroll would clip it): a bottom sheet on
  // phones, from 768px a popup under the chip, placed from the chip's position on screen.
  const inPortal = (node: ReactNode) => createPortal(node, document.body);
  const anchor = () => {
    const r = box.current?.getBoundingClientRect();
    if (!r || window.matchMedia("(max-width: 47.99rem)").matches) return undefined;
    return { top: r.bottom + 8, left: Math.max(8, Math.min(r.left, window.innerWidth - 360)) };
  };

  if (fromName)
    return (
      <span className="flex flex-col gap-1">
        <span className="filter-chip gap-sp-sm pr-0" data-selected="true">
          <Icon name="pin" size={16} />
          <span className="whitespace-nowrap text-on-ink-muted">
            {t(locale, "distFrom.label")}:
          </span>
          <b className="font-semibold">{fromName}</b>
          {saved && !alreadySaved && (
            <button
              type="button"
              disabled={pending}
              onClick={saveCurrent}
              className="relative flex items-center px-1 font-semibold text-surface underline before:absolute before:-inset-y-2 before:inset-x-0 before:content-[''] disabled:opacity-60"
            >
              {t(locale, "distFrom.save")}
            </button>
          )}
          {saved && alreadySaved && (
            <span className="text-on-ink-muted">{t(locale, "distFrom.saved")}</span>
          )}
          <Link
            href={cleared}
            aria-label={t(locale, "distFrom.remove")}
            className="relative flex size-8 items-center justify-center rounded-chip text-surface no-underline before:absolute before:-inset-1 before:content-[''] hover:text-surface"
          >
            ✕
          </Link>
        </span>
        {error && (
          <span role="alert" className="text-small text-danger">
            {error}
          </span>
        )}
      </span>
    );

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => {
          setPos(anchor());
          setOpen(!open);
        }}
        className="filter-chip"
      >
        <Icon name="pin" size={16} />
        <span className="whitespace-nowrap">
          <span className="sm:hidden">{t(locale, "distFrom.short")}</span>
          <span className="max-sm:hidden">{t(locale, "distFrom.label")}:</span>
        </span>
        <span className="whitespace-nowrap max-sm:sr-only">{t(locale, "distFrom.add")}</span>
        <Chevron open={open} />
      </button>
      {open &&
        inPortal(
          <div
            id={id}
            ref={panel}
            style={pos}
            className="fixed inset-x-0 bottom-0 z-50 flex max-h-[80dvh] flex-col gap-2 overflow-y-auto rounded-t-panel bg-surface p-sp-md pb-sp-xl shadow-float md:inset-x-auto md:bottom-auto md:max-h-[70dvh] md:w-[22rem] md:rounded-card md:border md:border-line md:p-3 md:pb-3"
          >
            {saved && saved.length > 0 && (
              <div className="flex flex-col gap-1">
                <span className="text-label">{t(locale, "distFrom.yourPlaces")}</span>
                <ul className="flex flex-col">
                  {saved.map((p) => (
                    <li key={p.id} className="flex items-center">
                      <Link
                        href={savedHref(p)}
                        className="flex min-h-11 flex-1 items-center gap-2 rounded-control px-3 text-ink no-underline hover:bg-surface-subtle"
                      >
                        <Icon name={p.kind === "landmark" ? "college" : "pin"} size={16} />
                        <span className="font-semibold">{p.label}</span>
                      </Link>
                      <button
                        type="button"
                        disabled={pending}
                        onClick={() => remove(p.id)}
                        aria-label={t(locale, "distFrom.removeSaved", { place: p.label })}
                        className="flex size-11 items-center justify-center rounded-chip text-ink hover:bg-surface-subtle"
                      >
                        ✕
                      </button>
                    </li>
                  ))}
                </ul>
                {error && (
                  <p role="alert" className="text-small text-danger">
                    {error}
                  </p>
                )}
              </div>
            )}
            <button
              type="button"
              disabled={locating}
              onClick={() => void locateMe()}
              className="flex min-h-11 items-center gap-2 rounded-control px-3 text-left font-semibold text-ink hover:bg-surface-subtle disabled:opacity-60"
            >
              <Icon name="pin" size={16} />
              {t(locale, locating ? "search.locating" : "distFrom.useLocation")}
            </button>
            {error && !saved?.length && (
              <p role="alert" className="text-small text-danger">
                {error}
              </p>
            )}
            <label htmlFor={`${id}-q`} className="text-label">
              {t(locale, "distFrom.label")}
            </label>
            <input
              id={`${id}-q`}
              autoFocus
              value={q}
              onChange={(e) => {
                setQ(e.target.value.slice(0, 80));
                if (e.target.value.trim().length < 2) setPlaces(null);
              }}
              placeholder={t(locale, "distFrom.placeholder")}
              className="min-h-11 rounded-control border border-line-input px-3 text-body"
            />
            {places && places.length === 0 && (
              <p className="text-small text-ink-muted">{t(locale, "distFrom.none")}</p>
            )}
            {places && places.length > 0 && (
              <ul className="flex flex-col">
                {places.map((p) => (
                  <li key={`${p.kind}:${p.slug ?? p.ref}`}>
                    <button
                      type="button"
                      onClick={() => void choose(p)}
                      className="flex min-h-11 w-full flex-col items-start justify-center rounded-control px-3 py-1 text-left hover:bg-surface-subtle"
                    >
                      <span className="font-semibold">
                        {locale === "te" && p.name_te ? p.name_te : p.name}
                      </span>
                      {p.secondary && (
                        <span className="text-small text-ink-muted">{p.secondary}</span>
                      )}
                    </button>
                  </li>
                ))}
              </ul>
            )}
            <p className="text-small text-ink-muted">
              {t(locale, saved ? "distFrom.noteSignedIn" : "distFrom.note")}{" "}
              {t(locale, "distFrom.locationNote")}
            </p>
          </div>,
        )}
    </div>
  );
}
