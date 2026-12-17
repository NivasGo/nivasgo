"use client";

import type { InviteAccepted } from "@nivasgo/api-client";
import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useState, useTransition } from "react";

const primary =
  "flex h-12 w-full items-center justify-center rounded-chip bg-ink px-5 text-body font-semibold text-surface no-underline disabled:opacity-60 hover:bg-ink-hover hover:text-surface";

/** "Accept invite", then the done screen: where the stay (resident) or the console (warden/staff) now is. */
export function AcceptInvite({
  locale,
  accept,
}: {
  locale: Locale;
  accept: () => Promise<{ ok: true; data: InviteAccepted } | { ok: false; code: string }>;
}) {
  const [done, setDone] = useState<InviteAccepted | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (done) {
    const property = done.property_name ?? t(locale, "invite.page.propertyFallback");
    return (
      <section
        role="status"
        data-testid="invite-done"
        className="flex flex-col gap-3 rounded-card bg-available-bg p-5"
      >
        <h2 className="type-h3 text-available">{t(locale, "invite.page.doneTitle")}</h2>
        <p>
          {done.kind === "resident"
            ? t(locale, "invite.page.doneResident", { property })
            : t(locale, "invite.page.doneTeam", {
                property,
                role: done.role ? t(locale, `role.${done.role}`) : "",
              })}
        </p>
        {/* A full page load: the session's roles changed (a team invite adds one). */}
        <a href={done.kind === "resident" ? "/complaints" : "/owner"} className={primary}>
          {done.kind === "resident"
            ? t(locale, "invite.page.openStay")
            : t(locale, "invite.page.openConsole")}
        </a>
      </section>
    );
  }
  return (
    <div className="flex flex-col gap-2">
      <button
        type="button"
        disabled={pending}
        data-testid="invite-accept"
        className={primary}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await accept();
            if (r.ok) setDone(r.data);
            else setError(errorMessage(locale, r.code));
          })
        }
      >
        {t(locale, "invite.page.accept")}
      </button>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
    </div>
  );
}
