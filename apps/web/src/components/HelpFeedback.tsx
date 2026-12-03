"use client";

import { useState, useSyncExternalStore, useTransition } from "react";
import { sendHelpFeedback } from "@/app/help/actions";

/** "Was this helpful?" Yes / No. Remembered in this browser so it is asked once per article. */
export function HelpFeedback({
  slug,
  language,
  labels,
}: {
  slug: string;
  language: "en" | "te" | "hi";
  labels: { question: string; yes: string; no: string; thanks: string };
}) {
  const key = `nivasgo-help-${slug}`;
  const [answered, setDone] = useState(false);
  const [pending, start] = useTransition();
  const stored = useSyncExternalStore(
    (onChange) => {
      window.addEventListener("storage", onChange);
      return () => window.removeEventListener("storage", onChange);
    },
    () => {
      try {
        return localStorage.getItem(key);
      } catch {
        return null; // storage blocked: ask anyway
      }
    },
    () => null,
  );
  const done = answered || stored !== null;
  const answer = (helpful: boolean) =>
    start(async () => {
      await sendHelpFeedback(slug, helpful, language);
      try {
        localStorage.setItem(key, helpful ? "yes" : "no");
      } catch {
        // storage blocked: fine
      }
      setDone(true);
    });
  const button =
    "flex h-11 min-w-20 items-center justify-center rounded-chip border border-line-input bg-surface px-5 font-semibold text-ink hover:bg-surface-subtle disabled:opacity-60";
  return (
    <div
      aria-live="polite"
      className="flex flex-wrap items-center gap-3 rounded-card border border-line bg-surface-subtle p-4"
    >
      {done ? (
        <p className="font-semibold">{labels.thanks}</p>
      ) : (
        <>
          <p className="font-semibold">{labels.question}</p>
          <div className="flex gap-2">
            <button
              type="button"
              disabled={pending}
              onClick={() => answer(true)}
              className={button}
            >
              {labels.yes}
            </button>
            <button
              type="button"
              disabled={pending}
              onClick={() => answer(false)}
              className={button}
            >
              {labels.no}
            </button>
          </div>
        </>
      )}
    </div>
  );
}
