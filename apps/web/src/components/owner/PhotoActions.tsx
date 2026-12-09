"use client";

import type { Photo } from "@nivasgo/api-client";
import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useId, useState } from "react";
import { PhotoEditor, type EditorSource } from "@/components/owner/PhotoEditor";
import { btn } from "@/components/owner/ui";
import { preparePhoto } from "@/lib/downscale";

/** "Add photos": pick one or many, they open in the editor (nothing uploads until Save). */
export function AddPhotos({
  propertyId,
  locale,
  coverId,
}: {
  propertyId: string;
  locale: Locale;
  coverId?: string;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const id = useId();
  const [sources, setSources] = useState<EditorSource[] | null>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  // Remounts the file input so the same files can be chosen again.
  const [inputKey, setInputKey] = useState(0);

  const pick = async (files: File[]) => {
    if (!files.length) return;
    setBusy(true);
    setError(null);
    try {
      const out: EditorSource[] = [];
      for (const file of files) {
        const prepared = await preparePhoto(file);
        out.push({
          kind: "new",
          name: file.name,
          url: URL.createObjectURL(prepared.blob),
          prepared,
        });
      }
      setSources(out);
    } catch {
      setError(errorMessage(locale, "generic"));
    } finally {
      setBusy(false);
    }
  };

  const close = () => {
    sources?.forEach((s) => s.kind === "new" && URL.revokeObjectURL(s.url));
    setSources(null);
    setInputKey((k) => k + 1);
  };

  return (
    <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4">
      <span id={`${id}-l`} className="text-small font-medium text-ink-muted">
        {tr("owner.uploadPhoto")}
      </span>
      <label className="inline-flex w-fit cursor-pointer focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
        <input
          key={inputKey}
          type="file"
          multiple
          accept="image/jpeg,image/png,image/webp"
          aria-labelledby={`${id}-l`}
          onChange={(e) => pick(Array.from(e.target.files ?? []))}
          className="sr-only"
          disabled={busy}
          data-testid="photo-input"
        />
        <span className={btn.primary}>{busy ? tr("owner.uploading") : tr("pe.add")}</span>
      </label>
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
      {sources && (
        <PhotoEditor
          locale={locale}
          propertyId={propertyId}
          sources={sources}
          coverId={coverId}
          onClose={close}
        />
      )}
    </div>
  );
}

/** "Edit photo" on a tile; a photo from before the editor says why it cannot be edited instead. */
export function EditPhotoButton({
  photo,
  propertyId,
  locale,
  coverId,
  label,
}: {
  photo: Photo;
  propertyId: string;
  locale: Locale;
  coverId?: string;
  label?: MessageKey;
}) {
  const [open, setOpen] = useState(false);
  return (
    <>
      <button
        type="button"
        onClick={() => setOpen(true)}
        className={btn.secondary}
        aria-haspopup="dialog"
      >
        {t(locale, label ?? "pe.edit")}
      </button>
      {open && (
        <PhotoEditor
          locale={locale}
          propertyId={propertyId}
          sources={[{ kind: "existing", photo }]}
          coverId={coverId}
          onClose={() => setOpen(false)}
        />
      )}
    </>
  );
}
