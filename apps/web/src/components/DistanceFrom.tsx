"use client";

import { t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState } from "react";
import { Icon } from "@/components/icons";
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
 * Nothing about it is stored on the server.
 */
export function DistanceFrom({
  query,
  locale,
  near,
  fromName,
}: {
  query: SearchQuery;
  locale: Locale;
  near?: string;
  fromName: string | null;
}) {
  const router = useRouter();
  const id = useId();
  const [open, setOpen] = useState(false);
  const [q, setQ] = useState("");
  const [places, setPlaces] = useState<Place[] | null>(null);
  const box = useRef<HTMLDivElement>(null);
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
        e instanceof KeyboardEvent ? e.key === "Escape" : !box.current?.contains(e.target as Node)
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

  if (fromName)
    return (
      <span className="flex min-h-11 items-center gap-2 rounded-chip border border-ink bg-surface pl-4 text-small">
        <Icon name="pin" size={16} />
        <span className="text-ink-muted">{t(locale, "distFrom.label")}:</span>
        <b className="font-semibold">{fromName}</b>
        <Link
          href={cleared}
          aria-label={t(locale, "distFrom.remove")}
          className="flex size-11 items-center justify-center rounded-chip text-ink no-underline hover:bg-surface-subtle"
        >
          ✕
        </Link>
      </span>
    );

  return (
    <div ref={box} className="relative">
      <button
        type="button"
        aria-expanded={open}
        aria-controls={id}
        onClick={() => setOpen(!open)}
        className="flex min-h-11 items-center gap-2 rounded-chip border border-dashed border-line-input bg-surface px-4 text-small text-ink hover:bg-surface-subtle"
      >
        <Icon name="pin" size={16} />
        <span className="text-ink-muted">{t(locale, "distFrom.label")}:</span>
        <span className="font-semibold">{t(locale, "distFrom.add")}</span>
      </button>
      {open && (
        <div
          id={id}
          className="fixed inset-x-4 z-40 mt-2 flex flex-col gap-2 rounded-card border border-line bg-surface p-3 shadow-float md:absolute md:inset-x-auto md:right-0 md:w-[22rem]"
        >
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
          <p className="text-small text-ink-muted">{t(locale, "distFrom.note")}</p>
        </div>
      )}
    </div>
  );
}
