"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { reportProblemAction } from "@/app/account/actions";

const KINDS = ["booking_amount", "refund", "listing_mismatch", "conduct", "other"] as const;
type Kind = (typeof KINDS)[number];

/** "Report a problem" with a booking: what kind, what happened. NivasGo support answers. */
export function ReportProblem({ locale, bookingId }: { locale: Locale; bookingId: string }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState<Kind>("listing_mismatch");
  const [text, setText] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const ready = text.trim().length >= 20;

  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        className="flex min-h-11 items-center self-start text-caption underline"
      >
        {t(locale, "dispute.report")}
      </button>
    );
  return (
    <form
      className="flex flex-col gap-3 rounded-card-sm border border-line p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        start(async () => {
          setError(null);
          const r = await reportProblemAction(bookingId, kind, text);
          if (r.ok) setOpen(false);
          else setError(errorMessage(locale, r.code));
        });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="font-medium">{t(locale, "dispute.kind")}</span>
        <select
          value={kind}
          onChange={(e) => setKind(e.target.value as Kind)}
          className="h-11 rounded-control border border-line-input bg-ground px-3"
        >
          {KINDS.map((k) => (
            <option key={k} value={k}>
              {t(locale, `dispute.kind.${k}` as MessageKey)}
            </option>
          ))}
        </select>
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{t(locale, "dispute.what")}</span>
        <textarea
          rows={4}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="rounded-control border border-line-input p-3"
        />
        <span className="text-caption text-ink-600">{t(locale, "dispute.help")}</span>
      </label>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={!ready || pending}
          className="flex h-11 items-center rounded-control bg-teal-700 px-4 font-semibold text-ground disabled:opacity-60"
        >
          {t(locale, "dispute.send")}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex h-11 items-center rounded-control border border-line-input px-4"
        >
          {t(locale, "dispute.close")}
        </button>
      </div>
    </form>
  );
}
