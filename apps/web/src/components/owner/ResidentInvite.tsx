"use client";

import type { ResidentInvite as State } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, t, type Locale } from "@nivasgo/i18n";
import { useEffect, useState, useTransition } from "react";
import {
  makeResidentInvite,
  residentInviteState,
  stopResidentInvite,
  unlinkFromApp,
} from "@/app/owner/invite-actions";
import { InviteSheet, type OpenInvite } from "@/components/owner/InviteSheet";
import { btn } from "@/components/owner/ui";

/** On the resident panel: is the resident on the app, an invite waiting or expired, and "Invite to app". */
export function ResidentInvite({
  stayId,
  name,
  property,
  locale,
  consentPending = false,
}: {
  stayId: string;
  name: string;
  property: string;
  locale: Locale;
  /** Consent not given yet: the invite asks for it, so it can be sent even to a resident already on the app. */
  consentPending?: boolean;
}) {
  const [state, setState] = useState<State | null>(null);
  const [failed, setFailed] = useState(false);
  const [open, setOpen] = useState<OpenInvite | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const [unlinked, setUnlinked] = useState(false);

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
  const unlink = state.linked && (
    <div className="flex flex-col gap-1">
      <button
        type="button"
        disabled={pending}
        className={btn.secondary}
        data-testid="resident-unlink"
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await unlinkFromApp(stayId);
            if (!r.ok) return setError(errorMessage(locale, r.code));
            setState(r.data);
            setUnlinked(true);
          })
        }
      >
        {t(locale, "invite.unlink")}
      </button>
      <p className="text-small text-ink-muted">{t(locale, "invite.unlinkHelp")}</p>
    </div>
  );
  if (state.on_app && !consentPending)
    return (
      <div className="flex flex-col gap-2">
        <p data-testid="resident-on-app" className="font-medium text-available">
          {t(locale, "invite.onApp")}
        </p>
        {unlink}
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </div>
    );
  const invite = state.invite;
  return (
    <div className="flex flex-col gap-2" data-testid="resident-invite">
      {state.on_app && (
        <p data-testid="resident-on-app" className="font-medium text-available">
          {t(locale, "invite.onApp")}
        </p>
      )}
      {unlinked && (
        <p role="status" data-testid="resident-unlinked" className="text-ink-muted">
          {t(locale, "invite.unlinked")}
        </p>
      )}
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
