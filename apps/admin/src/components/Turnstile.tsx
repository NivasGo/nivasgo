"use client";

import { t, type Locale } from "@nivasgo/i18n";
import { useCallback, useEffect, useRef, useState } from "react";

type TurnstileApi = {
  render(el: HTMLElement, options: Record<string, unknown>): string;
  remove(id: string): void;
};
declare global {
  interface Window {
    turnstile?: TurnstileApi;
  }
}

const SCRIPT = "https://challenges.cloudflare.com/turnstile/v0/api.js?render=explicit";

/**
 * Cloudflare Turnstile on the admin login (a copy of apps/web's widget). Calls `onToken` with the token, or null when it expires or fails; the API verifies it. The site
 * key comes from TURNSTILE_SITE_KEY on the server (Cloudflare's always-pass test key in dev and CI).
 */
export function Turnstile({
  siteKey,
  onToken,
  locale,
}: {
  siteKey: string;
  onToken: (token: string | null) => void;
  /** Given: the "Protected by Cloudflare" line goes under the (invisible) check. */
  locale?: Locale;
}) {
  const box = useRef<HTMLDivElement>(null);
  const callback = useRef(onToken);
  useEffect(() => {
    callback.current = onToken;
  }, [onToken]);

  useEffect(() => {
    let id: string | undefined;
    let cancelled = false;
    const render = () => {
      if (cancelled || !box.current || !window.turnstile || id) return;
      id = window.turnstile.render(box.current, {
        sitekey: siteKey,
        language: "auto",
        // Managed mode, no visible box: Cloudflare shows something only when it needs the person to act.
        appearance: "interaction-only",
        callback: (token: string) => callback.current(token),
        "expired-callback": () => callback.current(null),
        "error-callback": () => callback.current(null),
      });
    };
    if (window.turnstile) render();
    else {
      let script = document.querySelector<HTMLScriptElement>("script[data-turnstile]");
      if (!script) {
        script = document.createElement("script");
        script.src = SCRIPT;
        script.async = true;
        script.dataset.turnstile = "1";
        document.head.appendChild(script);
      }
      script.addEventListener("load", render);
    }
    return () => {
      cancelled = true;
      if (id && window.turnstile) window.turnstile.remove(id);
    };
  }, [siteKey]);

  return (
    <>
      <div ref={box} data-testid="turnstile" />
      {locale && <ProtectedNote locale={locale} />}
    </>
  );
}

/** The only visible part of the check: a shield and "Protected by Cloudflare" (docs/design APPROVED, 2026-12-19). */
export function ProtectedNote({
  locale,
  text = "auth.protected",
  start = false,
}: {
  locale: Locale;
  text?: "auth.protected" | "auth.protectedNoSms";
  /** Left-aligned instead of centred. */
  start?: boolean;
}) {
  return (
    <p
      data-testid="protected-note"
      className={`flex items-center gap-2 text-small text-ink-subtle ${start ? "" : "justify-center"}`}
    >
      <svg
        width="16"
        height="16"
        viewBox="0 0 24 24"
        fill="none"
        stroke="currentColor"
        strokeWidth="2"
        aria-hidden="true"
        className="shrink-0 text-available"
      >
        <path d="M12 3l8 3v6c0 4.5-3.4 8-8 9-4.6-1-8-4.5-8-9V6z" />
        <path d="M8.5 12l2.5 2.5 4.5-5" />
      </svg>
      {t(locale, text)}
    </p>
  );
}

/**
 * The widget for sign-up, login and guest requests: `token` to send (null until Cloudflare answers; the API
 * then refuses with captcha_failed while TURNSTILE_AUTH is on), and `reset()` after each try, because a
 * token works once. No site key (null) shows nothing.
 */
export function useTurnstile(
  siteKey: string | null,
  locale?: Locale,
  text: "auth.protected" | "auth.protectedNoSms" = "auth.protected",
) {
  const [token, setToken] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const widget = siteKey ? <Turnstile key={round} siteKey={siteKey} onToken={setToken} /> : null;
  const reset = useCallback(() => {
    setToken(null);
    setRound((n) => n + 1);
  }, []);
  // The line goes where the form wants it (after the button); no site key, no check, no line.
  const note = siteKey && locale ? <ProtectedNote locale={locale} text={text} /> : null;
  return { token, widget, note, reset };
}
