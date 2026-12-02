"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { withdrawReviewAction } from "@/app/reviews/actions";

export function WithdrawReviewButton({ id, locale }: { id: string; locale: Locale }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="flex flex-col gap-1 self-start">
      <button
        type="button"
        disabled={pending}
        className="min-h-11 text-caption text-danger underline"
        onClick={() => {
          if (!window.confirm(t(locale, "review.withdrawConfirm"))) return;
          start(async () => {
            const r = await withdrawReviewAction(id);
            if (r.ok) router.refresh();
            else setError(errorMessage(locale, r.code));
          });
        }}
      >
        {t(locale, "review.withdraw")}
      </button>
      {error && (
        <span role="alert" className="text-caption text-danger">
          {error}
        </span>
      )}
    </span>
  );
}
