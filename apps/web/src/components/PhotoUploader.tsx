"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { completePhotoUploadAction, createPhotoUploadAction } from "@/app/owner/actions";

const LABELS = ["room", "bathroom", "food", "building", "other"] as const;

/** Presigned upload: ticket from the API (server action) -> PUT straight to storage -> complete. */
export function PhotoUploader({ propertyId, locale }: { propertyId: string; locale: Locale }) {
  const router = useRouter();
  const [file, setFile] = useState<File | null>(null);
  const [label, setLabel] = useState<(typeof LABELS)[number]>("room");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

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
      router.refresh();
    });

  return (
    <form
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:flex-row sm:items-end"
      onSubmit={(e) => {
        e.preventDefault();
        upload();
      }}
    >
      <label className="flex flex-1 flex-col gap-1 text-small font-medium text-ink-muted">
        {t(locale, "owner.uploadPhoto")}
        <input
          type="file"
          accept="image/jpeg,image/png,image/webp"
          onChange={(e) => setFile(e.target.files?.[0] ?? null)}
          className="min-h-11 text-body text-ink"
          required
        />
      </label>
      <select
        value={label}
        onChange={(e) => setLabel(e.target.value as (typeof LABELS)[number])}
        className="h-11 rounded-control border border-line-input px-2 text-body"
        aria-label="Label"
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
        className="h-11 rounded-chip bg-ink px-4 font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover"
      >
        {pending ? t(locale, "owner.uploading") : t(locale, "owner.uploadPhoto")}
      </button>
      {error && (
        <p role="alert" className="text-small text-danger sm:basis-full">
          {error}
        </p>
      )}
    </form>
  );
}
