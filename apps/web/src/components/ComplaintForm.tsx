"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { raiseComplaintAction } from "@/app/complaints/actions";
import { FileUpload } from "@/components/owner/FileUpload";

export const CATEGORIES = [
  "water",
  "electricity",
  "plumbing",
  "furniture",
  "cleaning",
  "food",
  "internet",
  "safety",
  "other",
] as const;
type Category = (typeof CATEGORIES)[number];

/** Raise a complaint about your current place to live (docs/adr/0032 §4): category, what is wrong, a photo. */
export function ComplaintForm({ locale }: { locale: Locale }) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const [category, setCategory] = useState<Category | null>(null);
  const [text, setText] = useState("");
  const [photo, setPhoto] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const complete = category !== null && text.trim().length >= 5;

  return (
    <form
      className="flex flex-col gap-5"
      onSubmit={(e) => {
        e.preventDefault();
        if (!complete) return;
        start(async () => {
          setError(null);
          const r = await raiseComplaintAction({
            category: category!,
            description: text.trim(),
            photo_upload_id: photo,
          });
          if (r.ok) router.push(`/complaints/${r.id}?sent=1`);
          else setError(errorMessage(locale, r.code));
        });
      }}
    >
      <fieldset className="flex flex-col gap-2">
        <legend className="font-medium">{tr("cp.category")}</legend>
        <div className="flex flex-wrap gap-2">
          {CATEGORIES.map((c) => (
            <button
              key={c}
              type="button"
              aria-pressed={category === c}
              onClick={() => setCategory(c)}
              className={`min-h-11 rounded-chip border px-4 ${
                category === c ? "border-ink bg-surface-subtle font-semibold" : "border-line-input"
              }`}
            >
              {tr(`cp.cat.${c}`)}
            </button>
          ))}
        </div>
      </fieldset>

      <label className="flex flex-col gap-1">
        <span className="font-medium">{tr("cp.description")}</span>
        <textarea
          name="description"
          rows={5}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          placeholder={tr("cp.descriptionHint")}
          className="rounded-control border border-line-input p-3"
        />
      </label>

      <div className="flex flex-col gap-1">
        {!photo ? (
          <FileUpload
            purpose="complaint_photo"
            accept="image/jpeg,image/png,image/webp"
            label={tr("cp.photo")}
            locale={locale}
            onUploaded={(uploadId) => setPhoto(uploadId)}
          />
        ) : (
          <span className="text-small text-available">✓ {tr("cp.photoAdded")}</span>
        )}
        <span className="text-small text-ink-muted">{tr("cp.photoPrivate")}</span>
      </div>

      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <button
        type="submit"
        disabled={!complete || pending}
        className="flex h-12 items-center justify-center rounded-chip bg-ink font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover"
      >
        {tr("cp.send")}
      </button>
    </form>
  );
}
