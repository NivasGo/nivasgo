"use client";

import type { ResidentInvite as State } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, t, type Locale } from "@nivasgo/i18n";
import { useEffect, useState, useTransition } from "react";
import {
  makeResidentInvite,
  residentInviteState,
  stopResidentInvite,
} from "@/app/owner/invite-actions";
import { InviteSheet, type OpenInvite } from "@/components/owner/InviteSheet";
import { btn } from "@/components/owner/ui";

/** On the resident panel: is the resident on the app, an invite waiting or expired, and "Invite to app". */
export function ResidentInvite({
  stayId,
  name,
  property,
  locale,
}: {
  stayId: string;
  name: string;
  property: string;
  locale: Locale;
}) {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<OpenInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const load = () =>
    residentInviteState(stayId).then((r) => {
      if (r.ok) setState(r.data);
      else setFailed(true);
    });
  useEffect(() => {
    void load();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [stayId]);

  if (failed)
    return (
      <button
        type="button"
        className={btn.secondary}
        onClick={() => {
          setFailed(false);
          void load();
        }}
      >
        {t(locale, "status.tryAgain")}
      </button>
    );
  if (!state) return null; // loading: the rest of the panel doesn't wait for it
  if (state.on_app)
    return (
      <p data-testid="resident-on-app" className="font-medium text-available">
        {t(locale, "invite.onApp")}
      </p>
    );
  const invite = state.invite;
  return (
    <div className="flex flex-col gap-2" data-testid="resident-invite">
      {invite && (
        <p className={invite.status === "expired" ? "text-warn-text" : "text-ink-muted"}>
          {invite.status === "expired"
            ? t(locale, "invite.expired")
            : t(locale, "invite.invited", { date: formatDayMonth(locale, invite.expires_at) })}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="button"
          disabled={pending}
          className={btn.secondary}
          data-testid="invite-to-app"
          onClick={() =>
            start(async () => {
              setError(null);
              const r = await makeResidentInvite(stayId);
              if (!r.ok) return setError(errorMessage(locale, r.code));
              setOpen({ kind: "resident", name, property, ...r.data });
              await load();
            })
          }
        >
          {invite ? t(locale, "invite.newLink") : t(locale, "invite.action")}
        </button>
      </div>
      {invite && <p className="text-small text-ink-muted">{t(locale, "invite.newLinkHelp")}</p>}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      {open && (
        <InviteSheet
          invite={open}
          locale={locale}
          onRevoke={async () => {
            const r = await stopResidentInvite(stayId);
            if (r.ok) setState(r.data);
            else setError(errorMessage(locale, r.code));
            return r.ok;
          }}
          onClose={() => setOpen(null)}
        />
      )}
    </div>
  );
}
