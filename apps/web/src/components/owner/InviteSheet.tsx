"use client";

import { formatDayMonth, localeNames, t, whatsAppShareUrl, type Locale } from "@nivasgo/i18n";
import QRCode from "qrcode";
import { useEffect, useRef, useState } from "react";
import { btn } from "@/components/owner/ui";

/** A link that was just made: shown only while this sheet is open (NivasGo can never show it again). */
export type OpenInvite = {
  kind: "resident" | "team";
  name: string;
  property: string;
  role?: "warden" | "staff";
  url: string;
  expiresAt: string;
};

/**
 * "Invite to app" (Srini's spec, 17 Dec 2026; docs/adr/0036 §7): the one-time link as a QR code to scan, Copy link,
 * and Share on WhatsApp (wa.me with the text ready, in English or Telugu, from the owner's own WhatsApp; NivasGo
 * sends nothing), when it stops working, and Revoke.
 */
export function InviteSheet({
  invite,
  locale,
  onRevoke,
  onClose,
}: {
  invite: OpenInvite;
  locale: Locale;
  onRevoke: () => Promise<boolean>;
  onClose: () => void;
}) {
  const dialog = useRef<HTMLDialogElement>(null);
  const [qr, setQr] = useState<string | null>(null);
  const [copied, setCopied] = useState(false);
  const [lang, setLang] = useState<"en" | "te">(locale === "te" ? "te" : "en");
  const [revoked, setRevoked] = useState(false);
  const [busy, setBusy] = useState(false);
  const roleText = invite.role ? t(locale, `role.${invite.role}`) : "";

  useEffect(() => {
    dialog.current?.showModal();
    let live = true;
    void QRCode.toDataURL(invite.url, { margin: 1, width: 240 }).then((d) => live && setQr(d));
    return () => {
      live = false;
    };
  }, [invite.url]);

  const date = formatDayMonth(lang, invite.expiresAt);
  const text = t(lang, invite.kind === "resident" ? "invite.share.resident" : "invite.share.team", {
    name: invite.name.split(" ")[0] ?? invite.name,
    property: invite.property,
    role: invite.role ? t(lang, `role.${invite.role}`) : "",
    link: invite.url,
    date,
  });

  return (
    <dialog
      ref={dialog}
      aria-labelledby="invite-title"
      data-testid="invite-sheet"
      onClose={onClose}
      className="m-auto w-[min(30rem,100vw-2rem)] rounded-panel bg-surface p-5 backdrop:bg-ink/40 max-md:mb-0 max-md:w-full max-md:max-w-full max-md:rounded-b-none"
    >
      <div className="flex flex-col gap-4">
        <h2 id="invite-title" className="type-h3">
          {t(locale, "invite.title", { name: invite.name })}
        </h2>
        {revoked ? (
          <p role="status" className="rounded-card bg-surface-subtle p-4">
            {t(locale, "invite.revoked")}
          </p>
        ) : (
          <>
            <p className="text-ink-muted">
              {invite.kind === "resident"
                ? t(locale, "invite.help.resident", { name: invite.name })
                : t(locale, "invite.help.team", { name: invite.name, role: roleText })}
            </p>
            <div className="flex flex-col items-center gap-2">
              {qr ? (
                // A data URL made in this browser from the link; next/image adds nothing here.
                // eslint-disable-next-line @next/next/no-img-element
                <img
                  src={qr}
                  alt={t(locale, "invite.qrAlt")}
                  width={240}
                  height={240}
                  className="rounded-control border border-line"
                />
              ) : (
                <span className="size-60 rounded-control bg-surface-subtle" aria-hidden />
              )}
              <b data-testid="invite-valid-till">
                {t(locale, "invite.validTill", { date: formatDayMonth(locale, invite.expiresAt) })}
              </b>
            </div>
            <p className="text-small text-warn-text">{t(locale, "invite.once")}</p>
            <button
              type="button"
              className={btn.secondary}
              data-testid="invite-copy"
              onClick={async () => {
                await navigator.clipboard.writeText(invite.url);
                setCopied(true);
              }}
            >
              {copied ? t(locale, "invite.copied") : t(locale, "invite.copy")}
            </button>
            <fieldset className="flex flex-col gap-2">
              <legend className="mb-1 font-medium">{t(locale, "invite.messageLanguage")}</legend>
              <div className="flex gap-2">
                {(["en", "te"] as const).map((l) => (
                  <button
                    key={l}
                    type="button"
                    aria-pressed={lang === l}
                    onClick={() => setLang(l)}
                    className={`${btn.secondary} ${lang === l ? "border-ink font-semibold" : ""}`}
                  >
                    {localeNames[l]}
                  </button>
                ))}
              </div>
            </fieldset>
            <a
              href={whatsAppShareUrl(text)}
              target="_blank"
              rel="noopener noreferrer"
              data-testid="invite-whatsapp"
              className={btn.brand}
            >
              {t(locale, "invite.whatsapp")}
            </a>
            <p className="text-small text-ink-muted">{t(locale, "invite.whatsappHelp")}</p>
          </>
        )}
        <div className="flex flex-wrap justify-between gap-2">
          {!revoked && (
            <button
              type="button"
              disabled={busy}
              className={btn.secondary}
              data-testid="invite-revoke"
              onClick={async () => {
                setBusy(true);
                setRevoked(await onRevoke());
                setBusy(false);
              }}
            >
              {t(locale, "invite.revoke")}
            </button>
          )}
          <button type="button" className={btn.primary} onClick={() => dialog.current?.close()}>
            {t(locale, "invite.done")}
          </button>
        </div>
      </div>
    </dialog>
  );
}
