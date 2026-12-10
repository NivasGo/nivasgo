"use client";

import { useRef } from "react";

import { photoSrcSet } from "@/lib/photo-sizes";

export type GalleryPhoto = {
  url: string;
  thumb_url?: string | null;
  card_url?: string | null;
  alt: string;
  width: number;
  height: number;
};

// The big tile is the full width on phones and half the grid from tablets up; the small tiles a quarter of it;
// the "all photos" dialog is one column up to 60rem.
const BIG_SIZES = "(min-width: 640px) 50vw, 100vw";
const TILE_SIZES = "(min-width: 640px) 25vw, 100vw";
const DIALOG_SIZES = "(min-width: 960px) 56rem, 100vw";

/** Listing photo grid (1 large + 4) with a dialog showing every photo. */
export function Gallery({
  photos,
  viewAllLabel,
  closeLabel,
  dialogLabel,
  emptyLabel,
}: {
  photos: GalleryPhoto[];
  viewAllLabel: string;
  closeLabel: string;
  dialogLabel: string;
  emptyLabel: string;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  if (photos.length === 0) {
    return (
      <div className="flex h-48 items-center justify-center rounded-card bg-surface-subtle text-ink-muted">
        {emptyLabel}
      </div>
    );
  }
  const [first, ...rest] = photos;
  // 1 large + 4 tiles; with fewer photos, 2 tiles or 1 tall tile, so no cell is ever left empty.
  const tiles = rest.length >= 4 ? 4 : rest.length >= 2 ? 2 : rest.length;
  // Every cell is 4:3: the whole grid is 8:3 with 4 tiles, 2:1 with 2 (big photo 4:3), 4:3 alone.
  const shape = tiles === 4 ? "sm:aspect-[8/3]" : tiles > 0 ? "sm:aspect-[2/1]" : "sm:aspect-[4/3]";
  const cols = tiles === 4 ? "sm:grid-cols-4" : tiles > 0 ? "sm:grid-cols-3" : "sm:grid-cols-1";
  return (
    <div className="relative">
      <div
        className={`grid aspect-[4/3] grid-cols-1 gap-2 overflow-hidden rounded-photo sm:grid-rows-2 ${shape} ${cols}`}
      >
        {first && (
          <button
            type="button"
            onClick={() => dialog.current?.showModal()}
            className={`bg-surface-subtle sm:row-span-2 ${tiles > 0 ? "sm:col-span-2" : ""}`}
            aria-label={viewAllLabel}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- CDN WebP from the photo pipeline */}
            <img
              src={first.card_url ?? first.url}
              srcSet={photoSrcSet(first)}
              sizes={BIG_SIZES}
              alt={first.alt}
              width={first.width}
              height={first.height}
              className="size-full object-cover"
            />
          </button>
        )}
        {rest.slice(0, tiles).map((p) => (
          <div
            key={p.url}
            className={`hidden bg-surface-subtle sm:block ${tiles === 1 ? "sm:row-span-2" : ""}`}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- CDN WebP from the photo pipeline */}
            <img
              src={p.thumb_url ?? p.card_url ?? p.url}
              srcSet={photoSrcSet(p)}
              sizes={TILE_SIZES}
              alt={p.alt}
              width={p.width}
              height={p.height}
              loading="lazy"
              className="size-full object-cover"
            />
          </div>
        ))}
      </div>
      <button
        type="button"
        onClick={() => dialog.current?.showModal()}
        className="absolute bottom-3 right-3 flex h-11 items-center gap-2 rounded-chip bg-surface px-4 font-semibold shadow-float"
      >
        {viewAllLabel}
      </button>
      <dialog
        ref={dialog}
        aria-label={dialogLabel}
        className="m-auto max-h-[92dvh] w-[min(60rem,100vw)] max-w-none rounded-card bg-surface p-0 backdrop:bg-ink/60 max-sm:h-dvh max-sm:max-h-none max-sm:w-full max-sm:rounded-none"
      >
        <div className="sticky top-0 z-10 flex justify-end bg-surface p-2">
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label={closeLabel}
            className="flex size-11 items-center justify-center rounded-full bg-surface-subtle text-ink hover:bg-line"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-6"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.5"
              aria-hidden
            >
              <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
            </svg>
          </button>
        </div>
        <ul className="flex flex-col gap-3 px-3 pb-6">
          {photos.map((p) => (
            <li key={p.url}>
              {/* eslint-disable-next-line @next/next/no-img-element -- CDN WebP from the photo pipeline */}
              <img
                src={p.card_url ?? p.url}
                srcSet={photoSrcSet(p)}
                sizes={DIALOG_SIZES}
                alt={p.alt}
                width={p.width}
                height={p.height}
                loading="lazy"
                className="aspect-[4/3] w-full rounded-control object-cover"
              />
            </li>
          ))}
        </ul>
      </dialog>
    </div>
  );
}
