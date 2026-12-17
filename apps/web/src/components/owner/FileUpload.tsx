"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useId, useState, useTransition } from "react";
import { completeUploadAction, createUploadAction } from "@/app/owner/actions";

type Purpose =
  | "listing_photo"
  | "compliance_doc"
  | "id_document"
  | "cctv_photo"
  | "deduction_photo"
  | "receipt_photo"
  | "review_photo"
  | "complaint_photo"
  | "consent_form";

/**
 * Picks a file and uploads it: presigned PUT straight to storage, then the API checks it.
 * Calls onUploaded(uploadId) when done. Nothing is public; private files are read only through
 * the audited /files endpoint.
 */
export function FileUpload({
  purpose,
  propertyId,
  residentId,
  docKind,
  accept,
  label,
  locale,
  onUploaded,
  disabled,
}: {
  purpose: Purpose;
  propertyId?: string;
  residentId?: string;
  docKind?: string;
  accept: string;
  label: string;
  locale: Locale;
  onUploaded: (uploadId: string, photoId?: string) => void;
  disabled?: boolean;
}) {
  const id = useId();
  const [state, setState] = useState<"idle" | "busy" | "done">("idle");
  const [error, setError] = useState<string | null>(null);
  const [, start] = useTransition();

  const upload = (file: File) =>
    start(async () => {
      setError(null);
      setState("busy");
      const ticket = await createUploadAction({
        purpose,
        contentType: file.type,
        size: file.size,
        propertyId,
        residentId,
        docKind,
      });
      if (!ticket.ok) {
        setState("idle");
        setError(errorMessage(locale, ticket.code));
        return;
      }
      const put = await fetch(ticket.ticket.url, {
        method: "PUT",
        body: file,
        headers: { "Content-Type": ticket.ticket.headers["Content-Type"] ?? file.type },
      }).catch(() => null);
      if (!put?.ok) {
        setState("idle");
        setError(errorMessage(locale, "generic"));
        return;
      }
      const done = await completeUploadAction(ticket.ticket.upload_id);
      if (!done.ok) {
        setState("idle");
        setError(errorMessage(locale, done.code));
        return;
      }
      setState("done");
      onUploaded(ticket.ticket.upload_id, done.data);
    });

  return (
    <div className="flex flex-col gap-1">
      <label htmlFor={id} className="font-medium">
        {label}
      </label>
      <input
        id={id}
        type="file"
        accept={accept}
        disabled={disabled || state === "busy"}
        onChange={(e) => {
          const f = e.target.files?.[0];
          if (f) upload(f);
        }}
        className="min-h-11 text-body file:mr-3 file:h-11 file:rounded-control file:border file:border-line-input file:bg-surface file:px-3"
      />
      {state === "busy" && (
        <span className="text-small text-ink-muted">{t(locale, "owner.uploading")}</span>
      )}
      {state === "done" && (
        <span className="text-small text-available">✓ {t(locale, "oc.res.uploaded")}</span>
      )}
      {error && (
        <span role="alert" className="text-small text-danger">
          {error}
        </span>
      )}
    </div>
  );
}
