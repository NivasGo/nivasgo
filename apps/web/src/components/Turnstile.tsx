"use client";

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
 * Cloudflare Turnstile, the check that a person is sending a form anyone can send (Contact us, grievance, the
 * app waitlist). Calls `onToken` with the token, or null when it expires or fails; the API verifies it. The site
 * key comes from TURNSTILE_SITE_KEY on the server (Cloudflare's always-pass test key in dev and CI).
 */
export function Turnstile({
  siteKey,
  onToken,
}: {
  siteKey: string;
  onToken: (token: string | null) => void;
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

  // 4.0625rem = the widget's 65px at the default text size; it keeps the space so the form does not jump.
  return <div ref={box} className="min-h-[4.0625rem]" data-testid="turnstile" />;
}

/**
 * The widget for sign-up, login and guest requests: `token` to send (null until Cloudflare answers; the API
 * then refuses with captcha_failed while TURNSTILE_AUTH is on), and `reset()` after each try, because a
 * token works once. No site key (null) shows nothing.
 */
export function useTurnstile(siteKey: string | null) {
  const [token, setToken] = useState<string | null>(null);
  const [round, setRound] = useState(0);
  const widget = siteKey ? <Turnstile key={round} siteKey={siteKey} onToken={setToken} /> : null;
  const reset = useCallback(() => {
    setToken(null);
    setRound((n) => n + 1);
  }, []);
  return { token, widget, reset };
}
