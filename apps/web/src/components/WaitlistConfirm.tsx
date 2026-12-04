"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useState, useTransition } from "react";
import { confirmWaitlist } from "@/app/contact/actions";

/** "Confirm" for the owner-app waitlist email link (the token stays in this page; nothing else is shown). */
export function WaitlistConfirm({ locale, token }: { locale: Locale; token: string }) {
  const [state, setState] = useState<{ ok: boolean; code?: string } | null>(
    token ? null : { ok: false, code: "confirm_invalid" },
  );
  const [pending, start] = useTransition();
  if (state?.ok)
    return (
      <p role="status" className="font-semibold text-available">
        {t(locale, "app.notify.done")}
      </p>
    );
  return (
    <div className="flex flex-col gap-3">
      {token && (
        <button
          type="button"
          disabled={pending}
          onClick={() => start(async () => setState(await confirmWaitlist({ token })))}
          className="flex h-12 items-center justify-center self-start rounded-chip bg-ink px-8 font-semibold text-surface hover:bg-ink-hover disabled:opacity-60"
        >
          {t(locale, "app.notify.confirm")}
        </button>
      )}
      {state && !state.ok && (
        <p role="alert" className="text-danger">
          {errorMessage(locale, state.code ?? "generic")}
        </p>
      )}
    </div>
  );
}
