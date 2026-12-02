"use client";

import { useRef } from "react";

export type GalleryPhoto = { url: string; alt: string; width: number; height: number };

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
      <div className="flex h-48 items-center justify-center rounded-card bg-photo-placeholder text-ink-600">
        {emptyLabel}
      </div>
    );
  }
  const [first, ...rest] = photos;
  return (
    <div className="relative">
      <div className="grid h-[260px] grid-cols-1 gap-2 overflow-hidden rounded-card sm:h-[408px] sm:grid-cols-4 sm:grid-rows-2">
        {first && (
          <button
            type="button"
            onClick={() => dialog.current?.showModal()}
            className="bg-photo-placeholder sm:col-span-2 sm:row-span-2"
            aria-label={viewAllLabel}
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- CDN WebP from the photo pipeline */}
            <img
              src={first.url}
              alt={first.alt}
              width={first.width}
              height={first.height}
              className="size-full object-cover"
            />
          </button>
        )}
        {rest.slice(0, 4).map((p) => (
          <div key={p.url} className="hidden bg-photo-placeholder sm:block">
            {/* eslint-disable-next-line @next/next/no-img-element -- CDN WebP from the photo pipeline */}
            <img
              src={p.url}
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
        className="absolute bottom-3 right-3 h-11 rounded-control border border-ink-900 bg-ground px-3 font-semibold sm:h-[34px]"
      >
        {viewAllLabel}
      </button>
      <dialog
        ref={dialog}
        aria-label={dialogLabel}
        className="m-auto max-h-[92dvh] w-[min(960px,100vw)] max-w-none rounded-card bg-ground p-0 backdrop:bg-ink-900/60"
      >
        <div className="sticky top-0 flex justify-end bg-ground p-2">
          <button
            type="button"
            onClick={() => dialog.current?.close()}
            aria-label={closeLabel}
            className="flex size-11 items-center justify-center text-[22px]"
          >
            ×
          </button>
        </div>
        <ul className="flex flex-col gap-3 px-3 pb-3">
          {photos.map((p) => (
            <li key={p.url}>
              {/* eslint-disable-next-line @next/next/no-img-element -- CDN WebP from the photo pipeline */}
              <img
                src={p.url}
                alt={p.alt}
                width={p.width}
                height={p.height}
                loading="lazy"
                className="w-full rounded-control"
              />
            </li>
          ))}
        </ul>
      </dialog>
    </div>
  );
}
