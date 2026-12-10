"use client";

import type { Photo } from "@nivasgo/api-client";
import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import {
  ADJUST_MAX,
  PHOTO_RATIO,
  STRAIGHTEN_MAX,
  cropAt,
  isSmallCrop,
  fullCrop,
  previewFilter,
  isAutoTallCrop,
  panCentre,
  previewLayout,
  roundCrop,
  workingSize,
  zoomOf,
  type Rotation,
  type Size,
} from "@nivasgo/photo-edit";
import { useRouter } from "next/navigation";
import { useEffect, useId, useRef, useState, type CSSProperties, type KeyboardEvent } from "react";
import {
  completePhotoUploadAction,
  createPhotoUploadAction,
  photoMasterAction,
  savePhotoEditsAction,
} from "@/app/owner/actions";
import { btn } from "@/components/owner/ui";
import type { PreparedPhoto } from "@/lib/downscale";

type Label = Photo["label"];
const LABELS: Label[] = ["room", "bathroom", "food", "building", "other"];

/** What the owner can change on one photo: zoom and centre give the crop (always 4:3 of the working image). */
type Edits = {
  zoom: number;
  cx: number;
  cy: number;
  rotation: Rotation;
  straighten: number;
  brightness: number;
  contrast: number;
  autoFix: boolean;
};

type Master = { url: string; width: number; height: number };
type Blocked = "old" | "later" | "error";

export type EditorSource =
  | { kind: "new"; name: string; url: string; prepared: PreparedPhoto }
  | { kind: "existing"; photo: Photo };

/** What counts as a change on an item: the edits, the tag and the cover choice. */
const sig = (it: { edits: Edits; label: Label; cover: boolean }) =>
  JSON.stringify([it.edits, it.label, it.cover]);

type Item = {
  key: string;
  source: EditorSource;
  edits: Edits;
  initial: string;
  label: Label;
  cover: boolean;
  master: Master | "loading" | Blocked | null;
  saved: boolean;
  error: string | null;
};

const fresh = (work: Size): Edits => {
  const c = fullCrop(work);
  return {
    zoom: 1,
    cx: c.x + c.w / 2,
    cy: c.y + c.h / 2,
    rotation: 0,
    straighten: 0,
    brightness: 0,
    contrast: 0,
    autoFix: false,
  };
};

function startItem(src: EditorSource, i: number, coverId: string | undefined): Item {
  if (src.kind === "new") {
    const edits = fresh({ width: src.prepared.width, height: src.prepared.height });
    return {
      key: `n${i}`,
      source: src,
      edits,
      initial: sig({ edits, label: "room", cover: false }),
      label: "room",
      cover: false,
      master: { url: src.url, width: src.prepared.width, height: src.prepared.height },
      saved: false,
      error: null,
    };
  }
  const p = src.photo;
  const e = p.edit;
  const known = e?.has_master && e.master_width && e.master_height;
  let edits: Edits | null = null;
  if (known && e) {
    const master = { width: e.master_width as number, height: e.master_height as number };
    const work = workingSize(master, e.rotation, e.straighten);
    const z = e.crop ? zoomOf(work, e.crop) : null;
    const base = fresh(work);
    edits = {
      ...base,
      ...(z ? { zoom: z.zoom, cx: z.cx, cy: z.cy } : {}),
      rotation: e.rotation,
      straighten: e.straighten,
      brightness: e.brightness,
      contrast: e.contrast,
      autoFix: e.auto_fix,
    };
  }
  const edits0 = edits ?? fresh({ width: p.width, height: p.height });
  return {
    key: p.id,
    source: src,
    edits: edits0,
    initial: sig({ edits: edits0, label: p.label, cover: p.id === coverId }),
    label: p.label,
    cover: p.id === coverId,
    master: known ? null : "old",
    saved: false,
    error: null,
  };
}

/** Measures an element's width (the preview frames scale to their box). */
function useWidth<T extends HTMLElement>() {
  // A callback ref: the frame may appear only after the photo has loaded.
  const [el, setEl] = useState<T | null>(null);
  const [width, setWidth] = useState(0);
  useEffect(() => {
    if (!el) return;
    const ro = new ResizeObserver(() => setWidth(el.clientWidth));
    ro.observe(el);
    return () => ro.disconnect();
  }, [el]);
  return [setEl, width] as const;
}

function imgStyle(layout: ReturnType<typeof previewLayout>, filter: string): CSSProperties {
  return {
    position: "absolute",
    maxWidth: "none",
    width: layout.width,
    height: layout.height,
    left: layout.left,
    top: layout.top,
    transform: `rotate(${layout.rotate}deg)`,
    transformOrigin: "center",
    filter,
  };
}

/**
 * The owner's photo editor (docs/design/proposals/2026-12-09-photo-editor, owner web). It only previews: the
 * crop, turn, straighten and light settings go to the API as numbers and the server renders the photo from the
 * private master. The preview geometry is `@nivasgo/photo-edit`, which mirrors `working_size` in apps/api/app/photos.py.
 */
export function PhotoEditor({
  locale,
  propertyId,
  sources,
  coverId,
  startAt = 0,
  onClose,
  onAddMore,
}: {
  locale: Locale;
  propertyId: string;
  sources: EditorSource[];
  coverId?: string;
  startAt?: number;
  onClose: () => void;
  onAddMore?: () => void;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const uid = useId();
  const dialog = useRef<HTMLDialogElement>(null);
  const [items, setItems] = useState<Item[]>(() => sources.map((s, i) => startItem(s, i, coverId)));
  const [at, setAt] = useState(startAt);
  const [busy, setBusy] = useState(false);
  const cur = items[at];

  useEffect(() => {
    dialog.current?.showModal();
  }, []);

  const patch = (key: string, f: (it: Item) => Item) =>
    setItems((all) => all.map((it) => (it.key === key ? f(it) : it)));
  const setEdits = (change: Partial<Edits>) =>
    cur && patch(cur.key, (it) => ({ ...it, saved: false, edits: { ...it.edits, ...change } }));

  const asked = useRef(new Set<string>());
  // Existing photos: fetch the private master when first shown.
  useEffect(() => {
    if (!cur || cur.source.kind !== "existing" || cur.master !== null) return;
    const key = cur.key;
    const id = cur.source.photo.id;
    if (asked.current.has(key)) return;
    asked.current.add(key);
    photoMasterAction(id).then((r) =>
      patch(key, (it) => ({
        ...it,
        master:
          r.ok && r.data
            ? r.data
            : r.ok
              ? "error"
              : r.code === "photo_not_editable"
                ? "later"
                : "error",
      })),
    );
  }, [cur]);

  // A new photo always needs saving; an existing one only when something changed.
  const isPending = (it: Item) => !it.saved && (it.source.kind === "new" || sig(it) !== it.initial);
  const unsaved = items.some(isPending);
  const requestClose = () => {
    if (!busy && unsaved && !window.confirm(tr("pe.discard"))) return;
    dialog.current?.close();
    onClose();
  };

  const saveOne = async (it: Item): Promise<boolean> => {
    if (typeof it.master !== "object" || it.master === null) return false;
    const m = it.master;
    const work = workingSize(m, it.edits.rotation, it.edits.straighten);
    const e = it.edits;
    const body = {
      edits: {
        crop: roundCrop(cropAt(work, e.zoom, e.cx, e.cy)),
        rotation: e.rotation,
        straighten: e.straighten,
        brightness: e.brightness,
        contrast: e.contrast,
        auto_fix: e.autoFix,
      },
      label: it.label,
      ...(it.cover ? { sortOrder: 0 } : {}),
    };
    const fail = (code: string) => {
      patch(it.key, (x) => ({ ...x, error: errorMessage(locale, code) }));
      return false;
    };
    let photoId: string;
    if (it.source.kind === "new") {
      const { blob } = it.source.prepared;
      const ticket = await createPhotoUploadAction(propertyId, blob.type, blob.size);
      if (!ticket.ok) return fail(ticket.code);
      const headers = { "Content-Type": ticket.ticket.headers["Content-Type"] ?? blob.type };
      const put = await fetch(ticket.ticket.url, { method: "PUT", body: blob, headers });
      if (!put.ok) return fail("generic");
      const done = await completePhotoUploadAction(ticket.ticket.upload_id, it.label);
      if (!done.ok || !done.data) return fail(done.ok ? "generic" : done.code);
      photoId = done.data;
    } else {
      photoId = it.source.photo.id;
    }
    const r = await savePhotoEditsAction(photoId, body);
    if (!r.ok) return fail(r.code);
    patch(it.key, (x) => ({ ...x, saved: true, error: null, initial: sig(x) }));
    return true;
  };

  const save = async (list: Item[]) => {
    setBusy(true);
    setItems((all) => all.map((x) => ({ ...x, error: null })));
    let ok = true;
    for (const it of list) ok = (await saveOne(it)) && ok;
    setBusy(false);
    router.refresh();
    if (ok && list.length === items.filter(isPending).length) {
      dialog.current?.close();
      onClose();
    } else if (ok) {
      const next = items.findIndex((x) => isPending(x) && !list.includes(x));
      if (next >= 0) setAt(next);
    }
  };

  const pending = items.filter(isPending);
  const canSave = (it: Item) => typeof it.master === "object" && it.master !== null;

  return (
    <dialog
      ref={dialog}
      aria-labelledby={`${uid}-h`}
      onCancel={(e) => {
        e.preventDefault();
        requestClose();
      }}
      className="m-auto h-[min(100dvh-1rem,56rem)] w-[min(76rem,100vw-1rem)] overflow-hidden rounded-panel bg-surface p-0 backdrop:bg-ink/50 max-md:h-dvh max-md:max-h-none max-md:w-full max-md:max-w-full max-md:rounded-none"
    >
      <div className="flex h-full flex-col">
        <header className="flex items-center justify-between gap-3 border-b border-line px-4 py-3 sm:px-6">
          <h2 id={`${uid}-h`} className="type-h3">
            {tr("pe.title")}
          </h2>
          <div className="flex items-center gap-3">
            {items.length > 1 && (
              <span className="text-small text-ink-muted">
                {tr("pe.count", { n: at + 1, total: items.length })}
              </span>
            )}
            <button
              type="button"
              onClick={requestClose}
              aria-label={tr("pe.close")}
              className="inline-flex size-11 items-center justify-center rounded-full text-ink hover:bg-surface-subtle"
            >
              <svg
                viewBox="0 0 24 24"
                className="size-6"
                fill="none"
                stroke="currentColor"
                strokeWidth="2"
              >
                <path d="M6 6l12 12M18 6L6 18" strokeLinecap="round" />
              </svg>
            </button>
          </div>
        </header>

        <div className="min-h-0 flex-1 overflow-y-auto px-4 py-4 sm:px-6">
          {cur && (
            <EditorBody
              key={cur.key}
              locale={locale}
              item={cur}
              items={items}
              at={at}
              onPick={setAt}
              onEdits={setEdits}
              onLabel={(label) => patch(cur.key, (it) => ({ ...it, label, saved: false }))}
              onCover={() => patch(cur.key, (it) => ({ ...it, cover: !it.cover, saved: false }))}
              coverId={coverId}
              onAddMore={onAddMore}
              uid={uid}
            />
          )}
        </div>

        <footer className="flex items-center justify-end gap-2 border-t border-line px-4 py-3 sm:px-6">
          <div className="flex w-full items-center justify-end gap-2 [&>button]:min-w-0 max-sm:[&>button]:flex-auto max-sm:[&>button]:whitespace-nowrap max-sm:[&>button]:px-2 max-sm:[&>button]:text-small">
            <button
              type="button"
              onClick={requestClose}
              className="inline-flex h-11 items-center px-3 font-medium underline max-sm:hidden"
            >
              {tr("pe.cancel")}
            </button>
            <button
              type="button"
              disabled={busy || !cur || !isPending(cur) || !canSave(cur)}
              onClick={() => cur && save([cur])}
              className={pending.length > 1 ? btn.secondary : btn.primary}
            >
              {busy ? tr("pe.saving") : tr("pe.save.one")}
            </button>
            {pending.length > 1 && (
              <button
                type="button"
                disabled={busy || !pending.every(canSave)}
                onClick={() => save(pending)}
                className={btn.primary}
              >
                {tr("pe.save.all", { n: pending.length })}
              </button>
            )}
          </div>
        </footer>
      </div>
    </dialog>
  );
}

function EditorBody({
  locale,
  item,
  items,
  at,
  onPick,
  onEdits,
  onLabel,
  onCover,
  coverId,
  onAddMore,
  uid,
}: {
  locale: Locale;
  item: Item;
  items: Item[];
  at: number;
  onPick: (i: number) => void;
  onEdits: (e: Partial<Edits>) => void;
  onLabel: (l: Label) => void;
  onCover: () => void;
  coverId?: string;
  onAddMore?: () => void;
  uid: string;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const drag = useRef<{ x: number; y: number; cx: number; cy: number } | null>(null);
  const [stageRef, stageBox] = useWidth<HTMLDivElement>();
  const [prevRef, prevWidth] = useWidth<HTMLDivElement>();
  const m = typeof item.master === "object" && item.master !== null ? item.master : null;
  const e = item.edits;
  const photo = item.source.kind === "existing" ? item.source.photo : null;
  const state = photo?.edit ?? null;

  const notices = (
    <>
      {photo && state?.pending && (
        <p role="status" className="rounded-card bg-surface-subtle px-3 py-2 text-ink-hover">
          {tr("pe.waiting")}
        </p>
      )}
      {photo && !state?.pending && state?.rejection_reason && (
        <p role="status" className="rounded-card bg-danger-bg px-3 py-2 text-danger">
          {tr("pe.reEditRejected", { reason: state.rejection_reason })}
        </p>
      )}
    </>
  );

  const strip = (
    <div className="flex flex-col gap-2">
      {items.length > 1 && (
        <span className="text-small font-medium text-ink-muted">
          {tr("pe.picked", { n: items.length })}
        </span>
      )}
      <ul className="flex items-center gap-2 max-lg:overflow-x-auto max-lg:pb-1 lg:flex-wrap">
        {items.map((it, i) => (
          <li key={it.key} className="shrink-0">
            <button
              type="button"
              onClick={() => onPick(i)}
              aria-current={i === at}
              aria-label={tr("pe.count", { n: i + 1, total: items.length })}
              className={`relative block size-14 min-h-11 min-w-11 overflow-hidden rounded-control border-2 bg-surface-subtle ${i === at ? "border-ink" : "border-line"}`}
            >
              {/* eslint-disable-next-line @next/next/no-img-element -- local preview or short-lived link */}
              <img
                src={
                  it.source.kind === "new"
                    ? it.source.url
                    : (it.source.photo.thumb_url ?? it.source.photo.url ?? "")
                }
                alt=""
                className="size-full object-cover"
              />
              {it.saved && (
                <span
                  className="absolute bottom-0 right-0 bg-available px-1 text-label text-surface"
                  aria-hidden
                >
                  ✓
                </span>
              )}
            </button>
          </li>
        ))}
        {onAddMore && (
          <li>
            <button
              type="button"
              onClick={onAddMore}
              className={`${btn.secondary} h-14 px-3 text-small`}
            >
              {tr("pe.addMore")}
            </button>
          </li>
        )}
      </ul>
    </div>
  );

  if (item.master === "old" || item.master === "later" || item.master === "error") {
    return (
      <div className="flex flex-col gap-4">
        {notices}
        <p role="status" className="rounded-card bg-warn-bg px-3 py-2 text-warn-text">
          {item.master === "old"
            ? tr("pe.notEditable.old")
            : item.master === "later"
              ? tr("pe.notEditable.later")
              : errorMessage(locale, "generic")}
        </p>
        {strip}
      </div>
    );
  }
  if (!m) {
    return (
      <div className="flex flex-col gap-4">
        <p role="status" className="text-ink-muted">
          {tr("pe.loading")}
        </p>
        {strip}
      </div>
    );
  }

  const work = workingSize(m, e.rotation, e.straighten);
  const crop = cropAt(work, e.zoom, e.cx, e.cy);
  const filter = previewFilter(e.brightness, e.contrast, e.autoFix);
  // A large fixed 4:3 frame: the photo is magnified and moved behind it, so the stage shows exactly what is saved.
  const sw = Math.max(0, Math.min(stageBox, 560));
  const sh = sw / PHOTO_RATIO;
  const stageLayout = previewLayout(m, e.rotation, e.straighten, crop, sw);
  const thumbLayout = previewLayout(m, e.rotation, e.straighten, crop, prevWidth);

  const warnings: MessageKey[] = [];
  if (isSmallCrop(work, crop)) warnings.push("pe.warn.small");
  const codes = state?.quality ?? [];
  const lightFixed = e.autoFix || e.brightness >= 20;
  if (
    !lightFixed &&
    (item.source.kind === "new" ? item.source.prepared.dark : codes.includes("dark"))
  )
    warnings.push("pe.warn.dark");
  if (codes.includes("blurry")) warnings.push("pe.warn.blurry");

  // Drag the frame to move the crop; arrow keys do the same.
  const move = (dx: number, dy: number) => onEdits({ cx: e.cx + dx, cy: e.cy + dy });
  const keyMove = (ev: KeyboardEvent) => {
    const step = 0.02;
    const d: Record<string, [number, number]> = {
      ArrowLeft: [-step, 0],
      ArrowRight: [step, 0],
      ArrowUp: [0, -step],
      ArrowDown: [0, step],
    };
    const v = d[ev.key];
    if (!v) return;
    ev.preventDefault();
    move(v[0], v[1]);
  };

  const slider = (
    id: string,
    label: string,
    value: number,
    min: number,
    max: number,
    step: number,
    shown: string,
    set: (n: number) => void,
  ) => (
    <div className="flex flex-col">
      <div className="flex justify-between text-small font-medium">
        <label htmlFor={`${uid}-${id}`}>{label}</label>
        <span className="tabular-nums text-ink-muted">{shown}</span>
      </div>
      <input
        id={`${uid}-${id}`}
        type="range"
        min={min}
        max={max}
        step={step}
        value={value}
        onChange={(ev) => set(Number(ev.target.value))}
        className="h-11 w-full accent-ink"
      />
    </div>
  );

  const signed = (n: number) => (n > 0 ? `+${n}` : `${n}`);
  const card = "flex flex-col gap-3 rounded-card border border-line p-4";

  return (
    <div className="flex flex-col gap-3 lg:grid lg:grid-cols-[minmax(0,1.3fr)_minmax(0,1fr)] lg:gap-4">
      {/* On phones this block stays under the header while the controls scroll, so the crop is always in view. */}
      <div className="flex min-w-0 flex-col gap-2 max-lg:sticky max-lg:-top-4 max-lg:z-10 max-lg:pt-4 max-lg:-mx-4 max-lg:bg-surface max-lg:px-4 max-lg:pb-2 sm:max-lg:-mx-6 sm:max-lg:px-6 lg:col-start-1 lg:row-start-1 lg:gap-3">
        <div ref={stageRef} className="flex justify-center rounded-card bg-ink p-0">
          <div
            className="relative touch-none overflow-hidden bg-ink"
            style={{ width: sw, height: sh }}
            data-testid="crop-stage"
          >
            {/* eslint-disable-next-line @next/next/no-img-element -- preview from the private master */}
            <img src={m.url} alt="" draggable={false} style={imgStyle(stageLayout, filter)} />
            <div
              role="group"
              tabIndex={0}
              aria-label={tr("pe.crop.frame")}
              onKeyDown={keyMove}
              onPointerDown={(ev) => {
                ev.currentTarget.setPointerCapture(ev.pointerId);
                drag.current = { x: ev.clientX, y: ev.clientY, cx: e.cx, cy: e.cy };
              }}
              onPointerMove={(ev) => {
                const d = drag.current;
                if (!d || !sw) return;
                onEdits(panCentre(work, e.zoom, d, ev.clientX - d.x, ev.clientY - d.y, sw));
              }}
              onPointerUp={() => (drag.current = null)}
              onPointerCancel={() => (drag.current = null)}
              className="absolute inset-0 cursor-move touch-none border-2 border-surface outline-offset-[-4px] focus-visible:outline-2 focus-visible:outline-focus"
              data-testid="crop-frame"
            >
              {[1, 2].map((k) => (
                <span
                  key={`v${k}`}
                  aria-hidden
                  className="pointer-events-none absolute inset-y-0 w-px bg-surface/50"
                  style={{ left: `${(k / 3) * 100}%` }}
                />
              ))}
              {[1, 2].map((k) => (
                <span
                  key={`h${k}`}
                  aria-hidden
                  className="pointer-events-none absolute inset-x-0 h-px bg-surface/50"
                  style={{ top: `${(k / 3) * 100}%` }}
                />
              ))}
            </div>
          </div>
        </div>
        <div className="flex items-start gap-3 max-lg:items-center lg:flex-col lg:items-stretch lg:gap-3">
          <div className="min-w-0 flex-1">{strip}</div>
          <section
            className="flex shrink-0 flex-row-reverse items-center gap-2 lg:flex-row lg:gap-3 lg:rounded-card lg:border lg:border-line lg:p-4"
            aria-label={tr("pe.preview")}
          >
            <div ref={prevRef} className="w-20 shrink-0 lg:w-40">
              <div
                className="relative overflow-hidden rounded-control bg-surface-subtle"
                style={{ aspectRatio: PHOTO_RATIO }}
                data-testid="crop-preview"
              >
                {/* eslint-disable-next-line @next/next/no-img-element -- preview from the private master */}
                <img src={m.url} alt="" draggable={false} style={imgStyle(thumbLayout, filter)} />
              </div>
            </div>
            <p className="max-w-24 text-right text-small font-medium leading-tight lg:max-w-none lg:text-left">
              {tr("pe.preview")}
              <span className="max-lg:hidden"> · 4:3</span>
            </p>
          </section>
        </div>
      </div>

      <div className="flex min-w-0 flex-col gap-3 lg:col-start-1 lg:row-start-2">
        {notices}
        {warnings.length > 0 && (
          <div
            role="status"
            className="flex flex-col gap-1 rounded-card border border-warn-text bg-warn-bg px-3 py-2 text-warn-text"
          >
            {warnings.map((w) => (
              <p key={w}>{tr(w)}</p>
            ))}
            <p className="font-semibold">{tr("pe.warn.note")}</p>
          </div>
        )}
      </div>

      <div className="flex min-w-0 flex-col gap-3 lg:col-start-2 lg:row-span-2 lg:row-start-1">
        <section className={card} aria-labelledby={`${uid}-crop`}>
          <h3 id={`${uid}-crop`} className="font-semibold">
            {tr("pe.crop.title")}
          </h3>
          <p className="text-small text-ink-muted">
            {isAutoTallCrop(m, e) ? tr("pe.crop.portrait") : tr("pe.crop.help")}
          </p>
          {slider("zoom", tr("pe.zoom"), e.zoom, 1, 4, 0.01, `${Math.round(e.zoom * 100)}%`, (n) =>
            onEdits({ zoom: n }),
          )}
          {isSmallCrop(work, crop) && (
            <p role="status" data-testid="pe-zoom-warn" className="text-small text-warn-text">
              {tr("pe.warn.small")}
            </p>
          )}
          {slider(
            "str",
            tr("pe.straighten"),
            e.straighten,
            -STRAIGHTEN_MAX,
            STRAIGHTEN_MAX,
            0.5,
            `${e.straighten}°`,
            (n) => onEdits({ straighten: n }),
          )}
          <button
            type="button"
            className={`${btn.secondary} self-start`}
            onClick={() => onEdits({ rotation: ((e.rotation + 90) % 360) as Rotation })}
          >
            {tr("pe.rotate")}
          </button>
        </section>

        <section className={card} aria-labelledby={`${uid}-adj`}>
          <h3 id={`${uid}-adj`} className="font-semibold">
            {tr("pe.adjust")}
          </h3>
          <button
            type="button"
            aria-pressed={e.autoFix}
            onClick={() => onEdits({ autoFix: !e.autoFix })}
            className={`${e.autoFix ? btn.primary : btn.secondary} self-start`}
          >
            {tr("pe.autofix")}
          </button>
          <p className="text-small text-ink-muted">{tr("pe.autofixHelp")}</p>
          {slider(
            "br",
            tr("pe.brightness"),
            e.brightness,
            -ADJUST_MAX,
            ADJUST_MAX,
            1,
            signed(e.brightness),
            (n) => onEdits({ brightness: n }),
          )}
          {slider(
            "co",
            tr("pe.contrast"),
            e.contrast,
            -ADJUST_MAX,
            ADJUST_MAX,
            1,
            signed(e.contrast),
            (n) => onEdits({ contrast: n }),
          )}
          <button
            type="button"
            className={`${btn.secondary} self-start`}
            onClick={() => onEdits(fresh(workingSize(m, 0, 0)))}
          >
            {tr("pe.reset")}
          </button>
        </section>

        <section className={card}>
          <label className="flex flex-col gap-1 text-small font-medium" htmlFor={`${uid}-lab`}>
            {tr("oc.le.photoLabel")}
          </label>
          <div
            id={`${uid}-lab`}
            role="group"
            aria-label={tr("oc.le.photoLabel")}
            className="flex flex-wrap gap-2"
          >
            {LABELS.map((l) => (
              <button
                key={l}
                type="button"
                aria-pressed={item.label === l}
                onClick={() => onLabel(l)}
                className={`inline-flex h-11 items-center rounded-chip border px-4 ${item.label === l ? "border-ink bg-ink font-semibold text-surface" : "border-line-input bg-surface text-ink"}`}
              >
                {tr(`photo.label.${l}`)}
              </button>
            ))}
          </div>
          {photo?.id === coverId ? (
            <p
              data-testid="cover-state"
              className="inline-flex min-h-11 items-center self-start rounded-control bg-accent-tint px-4 font-semibold text-ink"
            >
              {tr("pe.coverIs")}
            </p>
          ) : (
            <button
              type="button"
              aria-pressed={item.cover}
              onClick={onCover}
              className={`${item.cover ? btn.primary : btn.secondary} self-start`}
            >
              {item.cover ? tr("pe.coverIs") : tr("oc.le.makeCover")}
            </button>
          )}
        </section>

        {item.error && (
          <p role="alert" className="rounded-card bg-danger-bg px-3 py-2 text-danger">
            {item.error}
          </p>
        )}
        <p className="text-small text-ink-muted">{tr("pe.saveNote")}</p>
      </div>
    </div>
  );
}
