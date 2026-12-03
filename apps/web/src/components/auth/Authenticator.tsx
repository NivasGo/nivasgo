"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import {
  confirmTotpAction,
  removeTotpAction,
  startTotpAction,
  verifyTotpAction,
} from "@/app/account/actions";

const input =
  "h-11 w-full max-w-[220px] rounded-control border border-line-input px-3 text-[15px] tracking-[0.2em]";
const primary =
  "flex h-11 items-center self-start rounded-control bg-teal-700 px-4 font-semibold text-ground disabled:opacity-60";
const secondary =
  "flex h-11 items-center self-start rounded-control border border-line-input px-4 disabled:opacity-60";

function CodeInput(props: {
  locale: Locale;
  value: string;
  onChange: (v: string) => void;
  recovery?: boolean;
}) {
  return (
    <input
      className={input}
      inputMode={props.recovery ? "text" : "numeric"}
      autoComplete="one-time-code"
      maxLength={props.recovery ? 20 : 6}
      value={props.value}
      onChange={(e) =>
        props.onChange(props.recovery ? e.target.value : e.target.value.replace(/\D/g, ""))
      }
      aria-label={t(props.locale, "login.code")}
    />
  );
}

/** Account: the optional authenticator app for owners, wardens and staff (add, or remove with a code). */
export function Authenticator({ locale, enrolled }: { locale: Locale; enrolled: boolean }) {
  const router = useRouter();
  const [qr, setQr] = useState<{ qr: string; secret: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [removing, setRemoving] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  const run = (fn: () => Promise<void>) => {
    setError(null);
    start(fn);
  };

  return (
    <section
      className="flex flex-col gap-3 rounded-card border border-line bg-ground p-5"
      data-testid="authenticator"
    >
      <h2 className="text-[18px] font-bold">{t(locale, "account.mfa.title")}</h2>
      {codes ? (
        <>
          <h3 className="font-semibold">{t(locale, "mfa.recoveryTitle")}</h3>
          <p className="text-caption text-ink-600">{t(locale, "mfa.recoveryHelp")}</p>
          <ul className="grid grid-cols-2 gap-2 font-mono text-body" data-testid="recovery-codes">
            {codes.map((c) => (
              <li key={c} className="rounded-control bg-ground-muted px-2 py-1">
                {c}
              </li>
            ))}
          </ul>
          <button
            type="button"
            className={primary}
            onClick={() => {
              setCodes(null);
              router.refresh();
            }}
          >
            {t(locale, "mfa.continue")}
          </button>
        </>
      ) : enrolled ? (
        <>
          <p className="text-ink-700">{t(locale, "account.mfa.on")}</p>
          {!removing ? (
            <button type="button" className={secondary} onClick={() => setRemoving(true)}>
              {t(locale, "account.mfa.remove")}
            </button>
          ) : (
            <form
              className="flex flex-col gap-3"
              onSubmit={(e) => {
                e.preventDefault();
                run(async () => {
                  const r = await removeTotpAction(code);
                  if (r.ok) {
                    setRemoving(false);
                    setCode("");
                    router.refresh();
                  } else setError(errorMessage(locale, r.code));
                });
              }}
            >
              <p className="text-caption text-ink-600">{t(locale, "account.mfa.removeHelp")}</p>
              <CodeInput locale={locale} value={code} onChange={setCode} />
              <button type="submit" className={secondary} disabled={pending || code.length !== 6}>
                {t(locale, "account.mfa.remove")}
              </button>
            </form>
          )}
        </>
      ) : !qr ? (
        <>
          <p className="text-ink-700">{t(locale, "account.mfa.help")}</p>
          <button
            type="button"
            className={secondary}
            disabled={pending}
            onClick={() =>
              run(async () => {
                const r = await startTotpAction();
                if (r.ok) setQr({ qr: r.qr, secret: r.secret });
                else setError(errorMessage(locale, r.code));
              })
            }
          >
            {t(locale, "account.mfa.add")}
          </button>
        </>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            run(async () => {
              const r = await confirmTotpAction(code);
              if (r.ok) {
                setQr(null);
                setCode("");
                setCodes(r.recoveryCodes);
              } else setError(errorMessage(locale, r.code));
            });
          }}
        >
          <p className="text-caption text-ink-600">{t(locale, "account.mfa.enrolHelp")}</p>
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL generated on the server */}
          <img src={qr.qr} alt={t(locale, "account.mfa.qrAlt")} width={220} height={220} />
          <p className="text-caption text-ink-600">
            {t(locale, "mfa.secret")}: <code className="break-all">{qr.secret}</code>
          </p>
          <CodeInput locale={locale} value={code} onChange={setCode} />
          <button type="submit" className={primary} disabled={pending || code.length !== 6}>
            {t(locale, "mfa.confirm")}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </section>
  );
}

/** After logging in: the authenticator code (or a recovery code) before owner screens open. */
export function VerifyAuthenticator({ locale, next }: { locale: Locale; next: string }) {
  const router = useRouter();
  const [recovery, setRecovery] = useState(false);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <form
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        setError(null);
        start(async () => {
          const r = await verifyTotpAction(code, recovery, next);
          if (r.ok) router.push(r.next);
          else setError(errorMessage(locale, r.code));
        });
      }}
    >
      <CodeInput locale={locale} value={code} onChange={setCode} recovery={recovery} />
      <button type="submit" className={primary} disabled={pending || code.length < 6}>
        {t(locale, "login.verify")}
      </button>
      <button
        type="button"
        className="min-h-11 self-start text-caption text-teal-700"
        onClick={() => {
          setRecovery(!recovery);
          setCode("");
        }}
      >
        {t(locale, "mfa.useRecovery")}
      </button>
      {error && (
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
