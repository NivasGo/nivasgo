"use client";

import { tokens } from "@nivasgo/ui-tokens";
import { useEffect, useRef, useState } from "react";

export type MapPin = { lat: number; lng: number; label: string; href?: string; selected?: boolean };
export type MapCircle = { lat: number; lng: number; radiusM: number };

type Provider = "google" | "ola" | "mappls";

/**
 * Browser side of MapView (MapView.tsx): locality-level pins and approximate-area circles (never exact
 * property points). The vendor and browser key come from the server as props, read from its runtime
 * environment, so one image serves every environment. Without a provider, or if it fails to load, an
 * SVG plan of the same pins is shown, so the page always works.
 * SDK loading follows the vendors' docs (2026-12); see docs/runbooks/go-live-config.md.
 */
export function MapCanvas({
  pins,
  circles = [],
  label,
  fallbackNote,
  failedNote,
  height = 320,
  provider: providerName,
  apiKey: key,
  onPick,
}: {
  pins: MapPin[];
  circles?: MapCircle[];
  label: string;
  fallbackNote?: string;
  failedNote: string;
  height?: number;
  /** google | ola | mappls; anything else shows the SVG plan. */
  provider: string;
  /** Browser key restricted to our domains (public by design; never the API's server key). */
  apiKey: string;
  /** Clicking a pin calls this with its index (pins without href). */
  onPick?: (index: number) => void;
}) {
  const provider = providerName as Provider | "";
  const live = (provider === "google" || provider === "ola" || provider === "mappls") && key !== "";
  const el = useRef<HTMLDivElement>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    if (!live || !el.current) return;
    let cancelled = false;
    const points = [...pins, ...circles];
    const center = points.length
      ? {
          lat: points.reduce((s, p) => s + p.lat, 0) / points.length,
          lng: points.reduce((s, p) => s + p.lng, 0) / points.length,
        }
      : { lat: 17.385, lng: 78.4867 };
    const zoom = circles.length === 1 && pins.length === 0 ? 14 : 12;
    draw(provider as Provider, key, el.current, center, zoom, pins, circles, onPick).catch(() => {
      if (!cancelled) setFailed(true);
    });
    return () => {
      cancelled = true;
    };
  }, [live, provider, key, pins, circles, onPick]);

  if (!live || failed) {
    return (
      <figure className="flex flex-col gap-2">
        <SchematicMap pins={pins} circles={circles} label={label} height={height} onPick={onPick} />
        <figcaption className="text-small text-ink-muted">
          {failed ? failedNote : fallbackNote}
        </figcaption>
      </figure>
    );
  }
  return (
    <div
      ref={el}
      role="region"
      aria-label={label}
      style={{ height }}
      className="w-full rounded-card"
    />
  );
}

function loadScript(src: string, globalName: string): Promise<void> {
  const w = window as unknown as Record<string, unknown>;
  if (w[globalName]) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const s = document.createElement("script");
    s.src = src;
    s.async = true;
    s.onload = () => resolve();
    s.onerror = () => reject(new Error("map sdk failed to load"));
    document.head.appendChild(s);
    setTimeout(() => reject(new Error("map sdk timeout")), 10_000);
  });
}

let googleReady: Promise<void> | null = null;

/**
 * Google's loader: the script's onload fires before google.maps.importLibrary exists, so wait for the
 * callback Google calls when it is ready. One load per page, however many maps or re-renders.
 */
function loadGoogle(key: string): Promise<void> {
  const w = window as unknown as Record<string, unknown> & {
    google?: { maps?: { importLibrary?: unknown } };
  };
  if (w.google?.maps?.importLibrary) return Promise.resolve();
  googleReady ??= new Promise<void>((resolve, reject) => {
    w.__nivasgoMapsReady = () => resolve();
    const s = document.createElement("script");
    s.src = `https://maps.googleapis.com/maps/api/js?key=${encodeURIComponent(key)}&v=weekly&loading=async&callback=__nivasgoMapsReady`;
    s.async = true;
    s.onerror = () => reject(new Error("map sdk failed to load"));
    document.head.appendChild(s);
    setTimeout(() => reject(new Error("map sdk timeout")), 10_000);
  }).catch((e) => {
    googleReady = null;
    throw e;
  });
  return googleReady;
}

/** GeoJSON polygon approximating a circle (for SDKs without a circle primitive). */
function circlePolygon(c: MapCircle, steps = 48): number[][] {
  const out: number[][] = [];
  const dLat = c.radiusM / 111_320;
  const dLng = c.radiusM / (111_320 * Math.cos((c.lat * Math.PI) / 180));
  for (let i = 0; i <= steps; i++) {
    const a = (i / steps) * 2 * Math.PI;
    out.push([c.lng + dLng * Math.cos(a), c.lat + dLat * Math.sin(a)]);
  }
  return out;
}

/* eslint-disable @typescript-eslint/no-explicit-any -- vendor SDKs have no types installed */
async function draw(
  provider: Provider,
  key: string,
  el: HTMLElement,
  center: { lat: number; lng: number },
  zoom: number,
  pins: MapPin[],
  circles: MapCircle[],
  onPick?: (index: number) => void,
) {
  const w = window as any;
  const teal = tokens.color.ink;
  if (provider === "google") {
    await loadGoogle(key);
    // With loading=async the classes exist only after importLibrary.
    const { Map: GMap, Circle } = await w.google.maps.importLibrary("maps");
    const { Marker, Animation } = await w.google.maps.importLibrary("marker");
    const map = new GMap(el, { center, zoom, streetViewControl: false, mapTypeControl: false });
    for (const c of circles)
      new Circle({
        map,
        center: c,
        radius: c.radiusM,
        strokeColor: teal,
        fillColor: teal,
        fillOpacity: 0.16,
      });
    pins.forEach((p, i) => {
      const m = new Marker({
        map,
        position: p,
        title: p.label,
        zIndex: p.selected ? 1000 : undefined,
        animation: p.selected ? Animation.BOUNCE : undefined,
      });
      if (p.href) m.addListener("click", () => (window.location.href = p.href!));
      else if (onPick) m.addListener("click", () => onPick(i));
    });
    return;
  }
  if (provider === "ola") {
    await loadScript(
      "https://www.unpkg.com/olamaps-web-sdk@1.4.0/dist/olamaps-web-sdk.umd.js",
      "OlaMaps",
    );
    const ola = new w.OlaMaps({ apiKey: key });
    const map = await ola.init({
      style: "https://api.olamaps.io/tiles/vector/v1/styles/default-light-standard/style.json",
      container: el,
      center: [center.lng, center.lat],
      zoom,
    });
    for (const p of pins) {
      const marker = new w.OlaMaps.Marker({ color: teal, anchor: "bottom" })
        .setLngLat([p.lng, p.lat])
        .setPopup(new w.OlaMaps.Popup().setText(p.label))
        .addTo(map);
      if (p.href)
        marker.getElement?.().addEventListener("click", () => (window.location.href = p.href!));
    }
    map.on("load", () => {
      circles.forEach((c, i) => {
        const id = `area-${i}`;
        map.addSource(id, {
          type: "geojson",
          data: { type: "Feature", geometry: { type: "Polygon", coordinates: [circlePolygon(c)] } },
        });
        map.addLayer({
          id,
          type: "fill",
          source: id,
          paint: { "fill-color": teal, "fill-opacity": 0.16 },
        });
        map.addLayer({
          id: `${id}-line`,
          type: "line",
          source: id,
          paint: { "line-color": teal, "line-width": 2 },
        });
      });
    });
    return;
  }
  await loadScript(
    `https://sdk.mappls.com/map/sdk/web?v=3.0&access_token=${encodeURIComponent(key)}`,
    "mappls",
  );
  const map = new w.mappls.Map(el, { center, zoom });
  for (const c of circles)
    new w.mappls.Circle({
      map,
      center: { lat: c.lat, lng: c.lng },
      radius: c.radiusM,
      fillColor: teal,
      fillOpacity: 0.16,
    });
  for (const p of pins)
    new w.mappls.Marker({
      map,
      position: { lat: p.lat, lng: p.lng },
      popupOptions: true,
      popupHtml: escapeHtml(p.label),
    });
}
/* eslint-enable @typescript-eslint/no-explicit-any */

function escapeHtml(s: string): string {
  return s.replace(/[&<>"']/g, (c) => `&#${c.charCodeAt(0)};`);
}

/** Tile-free plan: pins and circles projected into a box (equirectangular, fine at city scale). */
function SchematicMap({
  pins,
  circles,
  label,
  height,
  onPick,
}: {
  pins: MapPin[];
  circles: MapCircle[];
  label: string;
  height: number;
  onPick?: (index: number) => void;
}) {
  const W = 800;
  const H = Math.round((height / 320) * 400);
  const pts = [...pins, ...circles];
  // Pad by the largest circle so it fits with a margin (a lone circle fills ~80% of the height); at least
  // ~1 km around pins.
  const pad = Math.max(pins.length ? 0.01 : 0, ...circles.map((c) => (c.radiusM / 111_320) * 1.25));
  const lats = pts.map((p) => p.lat);
  const lngs = pts.map((p) => p.lng);
  const minLat = Math.min(...lats, Infinity) - pad;
  const maxLat = Math.max(...lats, -Infinity) + pad;
  const minLng = Math.min(...lngs, Infinity) - pad;
  const maxLng = Math.max(...lngs, -Infinity) + pad;
  // One scale for both axes (metres → px), centred: separate x/y scales stretched a circle taller than the box.
  const midLat = pts.length ? (minLat + maxLat) / 2 : 0;
  const cosLat = Math.cos(midLat * (Math.PI / 180));
  const spanX = (maxLng - minLng) * 111_320 * cosLat;
  const spanY = (maxLat - minLat) * 111_320;
  const pxPerMetre = Math.min((W - 80) / (spanX || 1), (H - 80) / (spanY || 1));
  const sx = (lng: number) =>
    pts.length ? W / 2 + (lng - (minLng + maxLng) / 2) * 111_320 * cosLat * pxPerMetre : W / 2;
  const sy = (lat: number) =>
    pts.length ? H / 2 - (lat - (minLat + maxLat) / 2) * 111_320 * pxPerMetre : H / 2;
  const metresPerUnit = 1 / pxPerMetre;
  return (
    <svg
      role="img"
      aria-label={label}
      viewBox={`0 0 ${W} ${H}`}
      className="w-full rounded-card bg-surface-subtle"
      style={{ maxHeight: height }}
    >
      {circles.map((c, i) => (
        <circle
          key={`c${i}`}
          cx={sx(c.lng)}
          cy={sy(c.lat)}
          r={Math.max(18, c.radiusM / (metresPerUnit || 1))}
          className="fill-ink/15 stroke-ink"
          strokeWidth="2"
        />
      ))}
      {pins.map((p, i) => {
        const body = (
          <g>
            <circle
              cx={sx(p.lng)}
              cy={sy(p.lat)}
              r={p.selected ? 10 : 7}
              className={p.selected ? "fill-available stroke-ink" : "fill-ink stroke-surface"}
              strokeWidth="2"
            />
            <text
              x={sx(p.lng) + 11}
              y={sy(p.lat) + 4}
              className="fill-ink stroke-surface-subtle text-small"
              paintOrder="stroke"
              strokeWidth="4"
            >
              {p.label}
            </text>
          </g>
        );
        return p.href ? (
          <a key={i} href={p.href} aria-label={p.label}>
            {body}
          </a>
        ) : onPick ? (
          <g key={i} onClick={() => onPick(i)} className="cursor-pointer">
            {body}
          </g>
        ) : (
          <g key={i}>{body}</g>
        );
      })}
    </svg>
  );
}
