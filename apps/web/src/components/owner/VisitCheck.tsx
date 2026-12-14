"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ownerAction } from "@/app/owner/requests/actions";
import { btn } from "@/components/owner/ui";

/**
 * "Did the visit happen?" for a confirmed visit whose time has passed (Srini, request 2026-12-13): Yes completes
 * it, No expires it (a no show). A visit never completes by itself; unanswered after 24 h the worker expires it.
 */
export function VisitCheck({ id, locale }: { id: string; locale: Locale }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const answer = (op: "complete_visit" | "no_show_visit") =>
    start(async () => {
      setError(null);
      const r = await ownerAction({ do: op, id });
      if (r.ok) router.refresh();
      else setError(errorMessage(locale, r.code));
    });
  return (
    <>
      <button
        type="button"
        disabled={pending}
        className={btn.primary}
        onClick={() => answer("complete_visit")}
      >
        {t(locale, "visit.happened.yes")}
      </button>
      <button
        type="button"
        disabled={pending}
        className={btn.secondary}
        onClick={() => answer("no_show_visit")}
      >
        {t(locale, "visit.happened.no")}
      </button>
      {error && (
        <span role="alert" className="basis-full text-small text-danger">
          {error}
        </span>
      )}
    </>
  );
}
