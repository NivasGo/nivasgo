"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useCallback, useEffect, useId, useRef, useState, type ReactNode } from "react";
import { reauthAction, sendReauthCodeAction, type Result } from "@/app/account/actions";
import { CodeField, ErrorNote, PasswordField, ui } from "@/components/auth/fields";

type Pending = { retry: () => Promise<Result>; resolve: (r: Result | null) => void };

/**
 * Step-up re-authentication (docs/adr/0022). `run(action)` calls a server action; if the API answers
 * 403 `reauth_required`, "Confirm it's you" opens (password, or a code to the account's own mobile) and the
 * action is retried once it is confirmed. Resolves with the action's final result, or null if the person
 * closed the dialog.
 */
export function useReauth(opts: { locale: Locale; phone: string; hasPassword: boolean }): {
  run: (action: () => Promise<Result>) => Promise<Result | null>;
  dialog: ReactNode;
} {
  const [pending, setPending] = useState<Pending | null>(null);

  const run = useCallback(async (action: () => Promise<Result>) => {
    const first = await action();
    if (first.ok || first.code !== "reauth_required") return first;
    return new Promise<Result | null>((resolve) => setPending({ retry: action, resolve }));
  }, []);

  const dialog = pending ? (
    <ConfirmItsYou
      {...opts}
      onConfirmed={async () => {
        const r = await pending.retry();
        setPending(null);
        pending.resolve(r);
      }}
      onCancel={() => {
        setPending(null);
        pending.resolve(null);
      }}
    />
  ) : null;
  return { run, dialog };
}

function ConfirmItsYou({
  locale,
  phone,
  hasPassword,
  onConfirmed,
  onCancel,
}: {
  locale: Locale;
  phone: string;
  hasPassword: boolean;
  onConfirmed: () => Promise<void>;
  onCancel: () => void;
}) {
  const titleId = useId();
  const panel = useRef<HTMLDivElement>(null);
  const [useCode, setUseCode] = useState(!hasPassword);
  const [password, setPassword] = useState("");
  const [codeSent, setCodeSent] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  // Plain state, not useTransition: the form that opened this dialog is still inside its own async
  // transition (waiting for the retry), and React keeps entangled transitions pending together.
  const [busy, setBusy] = useState(false);
  const start = async (work: () => Promise<void>) => {
    setBusy(true);
    try {
      await work();
    } finally {
      setBusy(false);
    }
  };
  const cancel = useRef(onCancel);
  useEffect(() => {
    cancel.current = onCancel;
  });

  useEffect(() => {
    panel.current?.querySelector<HTMLElement>("input, button")?.focus();
    const onKey = (e: KeyboardEvent) => e.key === "Escape" && cancel.current();
    window.addEventListener("keydown", onKey);
    return () => window.removeEventListener("keydown", onKey);
  }, []);

  const sendCode = () =>
    void start(async () => {
      setError(null);
      const r = await sendReauthCodeAction();
      if (r.ok) setCodeSent(true);
      else setError(errorMessage(locale, r.code));
    });

  const confirm = () =>
    void start(async () => {
      setError(null);
      const r = await reauthAction(useCode ? { phoneCode: code } : { password });
      if (!r.ok) return setError(errorMessage(locale, r.code));
      await onConfirmed();
    });

  return (
    <div className="fixed inset-0 z-50 flex items-center justify-center bg-ink-900/50 px-4">
      <div
        ref={panel}
        role="dialog"
        aria-modal="true"
        aria-labelledby={titleId}
        className="flex w-full max-w-[420px] flex-col gap-3 rounded-card bg-ground p-5 shadow"
      >
        <h2 id={titleId} className="text-[18px] font-bold">
          {t(locale, "reauth.title")}
        </h2>
        <p className="text-caption text-ink-600">
          {t(locale, hasPassword ? "reauth.help" : "reauth.helpCode")}
        </p>
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            confirm();
          }}
        >
          {!useCode && <PasswordField locale={locale} value={password} onChange={setPassword} />}
          {useCode &&
            (codeSent ? (
              <>
                <p role="status" className="text-caption text-ink-600">
                  {t(locale, "login.codeSent", { phone })}
                </p>
                <CodeField locale={locale} value={code} onChange={setCode} />
              </>
            ) : (
              <button
                type="button"
                className={`${ui.secondary} self-start`}
                onClick={sendCode}
                disabled={busy}
              >
                {t(locale, "login.sendOtp")}
              </button>
            ))}
          {hasPassword && (
            <button
              type="button"
              className={`${ui.link} self-start`}
              onClick={() => {
                setUseCode(!useCode);
                setError(null);
              }}
            >
              {t(locale, useCode ? "password.useCurrent" : "password.useCode")}
            </button>
          )}
          <div className="flex flex-wrap gap-2">
            <button
              type="submit"
              className={ui.primary}
              disabled={busy || (useCode ? code.length !== 6 : !password)}
            >
              {t(locale, "reauth.confirm")}
            </button>
            <button type="button" className={ui.secondary} onClick={onCancel}>
              {t(locale, "account.cancel")}
            </button>
          </div>
          <ErrorNote message={error} />
        </form>
      </div>
    </div>
  );
}
