"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { completePhotoUploadAction, createPhotoUploadAction } from "@/app/owner/actions";

const LABELS = ["room", "bathroom", "food", "building", "other"] as const;

/** Presigned upload: ticket from the API (server action) -> PUT straight to storage -> complete. */
export function PhotoUploader({ propertyId, locale }: { propertyId: string; locale: Locale }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState<(typeof LABELS)[number]>("room");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const id = useId();
  // Remounts the file input after an upload so the same file can be chosen again.
  const [inputKey, setInputKey] = useState(0);

  const upload = () =>
    start(async () => {
      if (!file) return;
      setError(null);
      const ticket = await createPhotoUploadAction(propertyId, file.type, file.size);
      if (!ticket.ok) return setError(errorMessage(locale, ticket.code));
      // Content-Length is set by the browser from the body; it must equal the signed size.
      const headers = { "Content-Type": ticket.ticket.headers["Content-Type"] ?? file.type };
      const put = await fetch(ticket.ticket.url, { method: "PUT", body: file, headers });
      if (!put.ok) return setError(errorMessage(locale, "generic"));
      const done = await completePhotoUploadAction(ticket.ticket.upload_id, label);
      if (!done.ok) return setError(errorMessage(locale, done.code));
      setFile(null);
      setInputKey((k) => k + 1);
      router.refresh();
    });

  return (
    <form
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:flex-row sm:flex-wrap sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        upload();
      }}
    >
      <div className="flex min-w-0 flex-col sm:flex-1 sm:basis-56 gap-1">
        <span id={`${id}-l`} className="text-small font-medium text-ink-muted">
          {t(locale, "owner.uploadPhoto")}
        </span>
        {/* A styled button and the chosen file's name instead of the browser's unstyled, untranslated control. */}
        <label className="flex min-h-11 min-w-0 cursor-pointer items-center gap-3 focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus">
          <input
            key={inputKey}
            type="file"
            accept="image/jpeg,image/png,image/webp"
            aria-labelledby={`${id}-l`}
            onChange={(e) => setFile(e.target.files?.[0] ?? null)}
            className="sr-only"
            required
          />
          <span className="inline-flex h-11 shrink-0 items-center rounded-chip border border-line-input bg-surface px-4 font-medium text-ink hover:bg-surface-subtle">
            {t(locale, "oc.le.choosePhoto")}
          </span>
          <span className={`min-w-0 truncate text-small ${file ? "text-ink" : "text-ink-muted"}`}>
            {file ? file.name : t(locale, "oc.le.noPhotoChosen")}
          </span>
        </label>
      </div>
      <div className="flex flex-wrap items-end gap-3">
        <select
          value={label}
          onChange={(e) => setLabel(e.target.value as (typeof LABELS)[number])}
          className="h-11 rounded-control border border-line-input bg-surface px-2 text-body"
          aria-label={t(locale, "oc.le.photoLabel")}
        >
          {LABELS.map((l) => (
            <option key={l} value={l}>
              {t(locale, `photo.label.${l}`)}
            </option>
          ))}
        </select>
        <button
          type="submit"
          disabled={!file || pending}
          className="h-11 whitespace-nowrap rounded-chip bg-ink px-4 font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover"
        >
          {pending ? t(locale, "owner.uploading") : t(locale, "owner.uploadPhoto")}
        </button>
      </div>
      {error && (
        <p role="alert" className="text-small text-danger sm:basis-full">
          {error}
        </p>
      )}
    </form>
  );
}
