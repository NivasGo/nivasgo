"use client";

import { errorMessage, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { submitWhenComplete } from "@/lib/code-input";
import {
  confirmEnrolmentAction,
  startEnrolmentAction,
  verifyTotpAction,
} from "@/app/login/actions";

const input = "h-11 rounded-control border border-line-input px-3 text-body tracking-[0.2em]";
const primary =
  "h-11 rounded-chip bg-ink px-4 font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover";

export function EnrolTotp({ locale }: { locale: Locale }) {
  const router = useRouter();
  const [qr, setQr] = useState<{ qr: string; secret: string } | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [code, setCode] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();

  if (codes) {
    return (
      <div className="flex flex-col gap-3">
        <h2 className="type-h3">{t(locale, "mfa.recoveryTitle")}</h2>
        <p className="text-small text-ink-muted">{t(locale, "mfa.recoveryHelp")}</p>
        <ul className="grid grid-cols-2 gap-2 font-mono text-body" data-testid="recovery-codes">
          {codes.map((c) => (
            <li key={c} className="rounded-control bg-surface-subtle px-2 py-1">
              {c}
            </li>
          ))}
        </ul>
        <button type="button" className={primary} onClick={() => router.push("/dashboard")}>
          {t(locale, "mfa.continue")}
        </button>
      </div>
    );
  }

  return (
    <div className="flex flex-col gap-3">
      <p className="text-small text-ink-muted">{t(locale, "mfa.enrolHelp")}</p>
      {!qr ? (
        <button
          type="button"
          className={primary}
          disabled={pending}
          onClick={() =>
            start(async () => {
              const r = await startEnrolmentAction();
              if (r.ok) setQr({ qr: r.qr, secret: r.secret });
              else setError(errorMessage(locale, r.code));
            })
          }
        >
          {t(locale, "mfa.start")}
        </button>
      ) : (
        <form
          className="flex flex-col gap-3"
          onSubmit={(e) => {
            e.preventDefault();
            start(async () => {
              const r = await confirmEnrolmentAction(code);
              if (r.ok) setCodes(r.recoveryCodes);
              else setError(errorMessage(locale, r.code));
            });
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element -- data URL generated on the server */}
          <img src={qr.qr} alt="TOTP QR code" width={220} height={220} className="self-center" />
          <p className="text-small text-ink-muted">
            {t(locale, "mfa.secret")}: <code className="break-all">{qr.secret}</code>
          </p>
          <input
            className={input}
            inputMode="numeric"
            autoComplete="one-time-code"
            maxLength={6}
            value={code}
            onChange={(e) => {
              const v = e.target.value.replace(/\D/g, "");
              setCode(v);
              if (v !== code) submitWhenComplete(e.currentTarget, v);
            }}
            aria-label={t(locale, "login.code")}
          />
          <button type="submit" className={primary} disabled={pending || code.length !== 6}>
            {t(locale, "mfa.confirm")}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </div>
  );
}

export function VerifyTotp({ locale }: { locale: Locale }) {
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
        start(async () => {
          const r = await verifyTotpAction(code, recovery);
          if (r.ok) router.push("/dashboard");
          else setError(errorMessage(locale, r.code));
        });
      }}
    >
      <input
        className={input}
        inputMode={recovery ? "text" : "numeric"}
        autoComplete="one-time-code"
        maxLength={recovery ? 20 : 6}
        value={code}
        onChange={(e) => {
          const v = recovery ? e.target.value : e.target.value.replace(/\D/g, "");
          setCode(v);
          if (!recovery && v !== code) submitWhenComplete(e.currentTarget, v);
        }}
        aria-label={t(locale, "login.code")}
      />
      <button type="submit" className={primary} disabled={pending || code.length < 6}>
        {t(locale, "login.verify")}
      </button>
      <button
        type="button"
        className="min-h-11 text-small text-ink"
        onClick={() => setRecovery(!recovery)}
      >
        {t(locale, "mfa.useRecovery")}
      </button>
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
    </form>
  );
}
