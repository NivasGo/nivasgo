"use client";

import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useId, useState, useTransition } from "react";
import { sendTicket, type Sent } from "@/app/contact/actions";
import { Select } from "@/components/ui/Select";
import { Turnstile } from "@/components/Turnstile";

const TOPICS = ["booking", "payment", "safety", "listing", "account", "other"] as const;

/**
 * "Write to us" (/contact) and the grievance complaint form (fixed topic "grievance"): name, mobile number
 * or email, topic, optional booking reference and message. Shows the ticket number when sent. Visitors pass a
 * Turnstile check (`siteKey`); logged-in people (`siteKey` null) don't.
 */
export function ContactForm({
  locale,
  grievance = false,
  siteKey,
}: {
  locale: Locale;
  grievance?: boolean;
  siteKey: string | null;
}) {
  const id = useId();
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const [f, setF] = useState({
    name: "",
    contact: "",
    topic: "booking",
    bookingRef: "",
    message: "",
  });
  const [result, setResult] = useState<Sent | null>(null);
  const [token, setToken] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const input = "field-control";
  const label = "field-box";

  if (result?.ok)
    return (
      <p role="status" className="rounded-card bg-available-bg p-4 font-semibold text-available">
        {tr(
          result.ackBy === "email"
            ? "contact.sentEmail"
            : result.ackBy === "sms"
              ? "contact.sentSms"
              : "contact.sentScreen",
          { ref: result.ref },
        )}
      </p>
    );

  return (
    <form
      className="flex flex-col gap-4"
      onSubmit={(e) => {
        e.preventDefault();
        start(async () =>
          setResult(
            await sendTicket({
              ...f,
              topic: grievance ? "grievance" : (f.topic as (typeof TOPICS)[number]),
              language: locale,
              turnstileToken: token,
            }),
          ),
        );
      }}
    >
      <label className={label}>
        <span className="field-label">{tr("contact.name")}</span>
        <input
          required
          minLength={2}
          maxLength={80}
          autoComplete="name"
          value={f.name}
          onChange={(e) => setF({ ...f, name: e.target.value })}
          className={input}
        />
      </label>
      <div className="flex flex-col gap-1">
        <label className={label}>
          <span className="field-label">{tr("contact.contact")}</span>
          <input
            required
            maxLength={254}
            autoComplete="email"
            inputMode="email"
            aria-describedby={`${id}-contact`}
            value={f.contact}
            onChange={(e) => setF({ ...f, contact: e.target.value })}
            className={input}
          />
        </label>
        <span id={`${id}-contact`} className="px-sp-md text-small text-ink-muted">
          {tr("contact.contactHint")}
        </span>
      </div>
      {!grievance && (
        <label className={label}>
          <span className="field-label">{tr("contact.topic")}</span>
          <Select
            value={f.topic}
            onChange={(v) => setF({ ...f, topic: v })}
            className={`${input} w-full after:absolute after:inset-0 after:content-['']`}
            wrapperClassName="inline-grid w-full min-w-0"
            locale={locale}
            label={tr("contact.topic")}
            options={TOPICS.map((x) => ({
              value: x,
              label: tr(`contact.topic.${x}` as MessageKey),
            }))}
          />
        </label>
      )}
      <label className={label}>
        <span className="field-label">{tr("contact.bookingRef")}</span>
        <input
          maxLength={40}
          value={f.bookingRef}
          onChange={(e) => setF({ ...f, bookingRef: e.target.value })}
          className={input}
        />
      </label>
      <div className="flex flex-col gap-1">
        <label className={label}>
          <span className="field-label">{tr("contact.message")}</span>
          <textarea
            required
            minLength={10}
            maxLength={2000}
            rows={5}
            aria-describedby={`${id}-msg`}
            value={f.message}
            onChange={(e) => setF({ ...f, message: e.target.value })}
            className={input}
          />
        </label>
        <span id={`${id}-msg`} className="px-sp-md text-small text-ink-muted">
          {tr("contact.messageHint")}
        </span>
      </div>
      {siteKey && <Turnstile siteKey={siteKey} onToken={setToken} locale={locale} />}
      {result && !result.ok && (
        <p role="alert" className="rounded-control bg-danger-bg p-3 text-danger">
          {result.code === "contact_required"
            ? tr("contact.contactInvalid")
            : errorMessage(locale, result.code)}
        </p>
      )}
      <button
        type="submit"
        disabled={pending || (!!siteKey && !token)}
        className="flex h-12 items-center justify-center self-start rounded-chip bg-ink px-8 font-semibold text-surface hover:bg-ink-hover disabled:opacity-60"
      >
        {tr("contact.send")}
      </button>
      <p className="text-small text-ink-muted">{tr("contact.privacy")}</p>
    </form>
  );
}
