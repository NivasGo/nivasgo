"use client";

import type { UpiPayment } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type Locale } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition } from "react";
import {
  reportUpiProblemAction,
  sayLinkPaidAction,
  sayPaidAction,
  startAgainAction,
  startBookingUpiAction,
} from "@/app/payment/upi-actions";
import { Icon } from "@/components/icons";
import { ownerFirstName } from "@/lib/upi";

const secondary =
  "flex h-11 w-full items-center justify-center gap-2 rounded-chip border border-line-input bg-surface px-4 font-semibold text-ink hover:bg-surface-subtle";
const primary =
  "flex h-12 w-full items-center justify-center gap-2 rounded-chip bg-ink px-5 text-body font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover";

/** Re-reads the page every few seconds while the owner has not answered, so Received shows up by itself. */
export function PollRefresh({ every = 8000 }: { every?: number }) {
  const router = useRouter();
  useEffect(() => {
    const id = setInterval(() => router.refresh(), every);
    return () => clearInterval(id);
  }, [router, every]);
  return null;
}

function CopyButton({
  text,
  label,
  locale,
  testId,
}: {
  text: string;
  label: string;
  locale: Locale;
  testId: string;
}) {
  const [done, setDone] = useState(false);
  return (
    <button
      type="button"
      data-testid={testId}
      className={secondary}
      onClick={async () => {
        try {
          await navigator.clipboard.writeText(text);
        } catch {
          /* no clipboard permission: the value is on screen to copy by hand */
        }
        setDone(true);
        setTimeout(() => setDone(false), 2000);
      }}
    >
      <Icon name={done ? "check" : "copy"} size={18} />
      {done ? t(locale, "upay.copied") : label}
    </button>
  );
}

/** "Report a problem": what happened (20+ characters) and, if known, the UPI reference. */
export function ReportUpiProblem({
  paymentId,
  locale,
  defaultOpen = false,
}: {
  paymentId: string;
  locale: Locale;
  defaultOpen?: boolean;
}) {
  const [open, setOpen] = useState(defaultOpen);
  const [text, setText] = useState("");
  const [upiRef, setUpiRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const router = useRouter();
  const ready = text.trim().length >= 20;
  if (!open)
    return (
      <button
        type="button"
        onClick={() => setOpen(true)}
        data-testid="upi-report-open"
        className="flex min-h-11 items-center justify-center rounded-chip border border-line-input px-4 font-semibold"
      >
        {t(locale, "upay.report")}
      </button>
    );
  return (
    <form
      className="flex flex-col gap-3 rounded-card border border-line p-4"
      onSubmit={(e) => {
        e.preventDefault();
        if (!ready) return;
        start(async () => {
          setError(null);
          const r = await reportUpiProblemAction(paymentId, text, upiRef);
          if (r.ok) router.refresh();
          else setError(errorMessage(locale, r.code));
        });
      }}
    >
      <label className="flex flex-col gap-1">
        <span className="font-medium">{t(locale, "upay.report.what")}</span>
        <textarea
          rows={4}
          maxLength={1000}
          value={text}
          onChange={(e) => setText(e.target.value)}
          className="rounded-control border border-line-input p-3"
        />
        <span className="text-small text-ink-muted">{t(locale, "upay.report.help")}</span>
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{t(locale, "upay.ref")}</span>
        <input
          inputMode="numeric"
          value={upiRef}
          onChange={(e) => setUpiRef(e.target.value)}
          className="h-11 rounded-control border border-line-input px-3"
        />
      </label>
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <div className="flex flex-wrap gap-2">
        <button
          type="submit"
          disabled={!ready || pending}
          className="flex h-11 items-center rounded-chip bg-ink px-4 font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover"
        >
          {t(locale, "upay.report.send")}
        </button>
        <button
          type="button"
          onClick={() => setOpen(false)}
          className="flex h-11 items-center rounded-chip border border-line-input px-4"
        >
          {t(locale, "dispute.close")}
        </button>
      </div>
    </form>
  );
}

/** Pay again / Start again: a fresh order for the same kind of payment. */
export function StartAgainButton({
  orderRef,
  label,
  locale,
  className = primary,
}: {
  orderRef: string;
  label: string;
  locale: Locale;
  className?: string;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="flex flex-1 flex-col gap-1">
      <button
        type="button"
        disabled={pending}
        data-testid="upi-start-again"
        className={className}
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await startAgainAction(orderRef);
            if (r.ok) router.push(`/payment/upi/${r.data.ref}`);
            else setError(errorMessage(locale, r.code));
          })
        }
      >
        {label}
      </button>
      {error && (
        <span role="alert" className="text-small text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

export const methodCard =
  "flex min-h-[4.5rem] w-full items-center gap-4 rounded-card border border-line-input bg-surface p-4 text-left text-ink no-underline hover:bg-surface-subtle disabled:opacity-60";

/** Inside a payment-method card: icon, title, one line of what it is, chevron. */
export function MethodLabel({
  icon,
  title,
  sub,
}: {
  icon: "mobile" | "card";
  title: string;
  sub: string;
}) {
  return (
    <>
      <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
        <Icon name={icon} size={22} />
      </span>
      <span className="flex min-w-0 flex-1 flex-col">
        <b>{title}</b>
        <span className="text-small text-ink-muted">{sub}</span>
      </span>
      <Icon name="chevron-right" size={20} />
    </>
  );
}

/** The Pay by UPI card on the choose screen: opens the order for this booking and goes to it. */
export function ChooseUpiButton({ bookingRef, locale }: { bookingRef: string; locale: Locale }) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  return (
    <span className="flex flex-col gap-1">
      <button
        type="button"
        disabled={pending}
        data-testid="choose-upi"
        onClick={() =>
          start(async () => {
            setError(null);
            const r = await startBookingUpiAction(bookingRef);
            if (r.ok) router.push(`/payment/upi/${r.data.ref}`);
            else setError(errorMessage(locale, r.code));
          })
        }
        className={methodCard}
      >
        <MethodLabel icon="mobile" title={t(locale, "upay.upi")} sub={t(locale, "upay.upi.sub")} />
      </button>
      {error && (
        <span role="alert" className="text-small text-danger">
          {error}
        </span>
      )}
    </span>
  );
}

/**
 * Screen 2: pay to the owner's UPI ID. Open UPI app (a upi:// link), the QR of the same link (a button on phones,
 * shown at once from desktop width), Copy UPI ID, Copy note, then I've paid with the optional UPI reference.
 */
export function UpiPayPanel({
  order,
  locale,
  qr,
  linkToken,
}: {
  order: UpiPayment;
  locale: Locale;
  qr: string;
  /** Opened from a pay link: "I've paid" goes through the link's token (no login). */
  linkToken?: string;
}) {
  const router = useRouter();
  const [showQr, setShowQr] = useState(false);
  const [upiRef, setUpiRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const name = ownerFirstName(order.upi_name);
  const amount = formatPaise(order.amount_paise);
  const digits = upiRef.replace(/\s/g, "");
  const refBad = digits !== "" && !/^[0-9]{12}$/.test(digits);

  const qrBlock = (visible: boolean, testId: string) => (
    <section
      aria-label={t(locale, "upay.scan")}
      className={`${visible ? "flex" : "hidden"} flex-col items-center gap-3 rounded-card border border-line bg-surface p-5`}
    >
      <b className="text-center">{t(locale, "upay.scan")}</b>
      {/* eslint-disable-next-line @next/next/no-img-element -- a data: URL drawn on the server */}
      <img
        src={qr}
        width={220}
        height={220}
        alt={t(locale, "upay.qrLabel", { amount, name: order.upi_name })}
        data-testid={testId}
        className="rounded-card border border-line"
      />
    </section>
  );

  return (
    <div className="grid gap-4 md:grid-cols-2 md:items-start">
      <div className="flex flex-col gap-4">
        <section className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5">
          <span className="text-ink-muted">{t(locale, "upay.payTo")}</span>
          <b className="text-lead uppercase">{order.upi_name}</b>
          <b data-testid="upi-id">{order.upi_id}</b>
          <p className="rounded-control bg-surface-subtle p-3 text-small text-ink-muted">
            {t(locale, "upay.shouldShow", { name: order.upi_name.toUpperCase() })}
          </p>
          <span className="text-ink-muted">{t(locale, "upay.amount")}</span>
          <b className="type-h2">{amount}</b>
        </section>

        <section className="flex flex-col gap-2 rounded-card bg-danger-bg p-4">
          <b data-testid="upi-note">{t(locale, "upay.note", { ref: order.ref })}</b>
          <CopyButton
            text={order.ref}
            label={t(locale, "upay.copy")}
            locale={locale}
            testId="upi-copy-note"
          />
          <span className="text-small text-ink-muted">{t(locale, "upay.noteWhy", { name })}</span>
        </section>

        <div className="flex flex-col gap-2 md:hidden">
          <a href={order.upi_link} data-testid="upi-open" className={primary}>
            <Icon name="mobile" size={18} />
            {t(locale, "upay.open")}
          </a>
          <button
            type="button"
            aria-expanded={showQr}
            data-testid="upi-show-qr"
            onClick={() => setShowQr((v) => !v)}
            className={secondary}
          >
            {t(locale, showQr ? "upay.hideQr" : "upay.showQr")}
          </button>
          {!showQr && (
            <span className="text-center text-small text-ink-muted">{t(locale, "upay.qrWhy")}</span>
          )}
        </div>
        <div className="md:hidden">{qrBlock(showQr, "upi-qr")}</div>
        <div className="md:hidden">
          <CopyButton
            text={order.upi_id}
            label={t(locale, "upay.copyId")}
            locale={locale}
            testId="upi-copy-id"
          />
        </div>

        <form
          className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5"
          onSubmit={(e) => {
            e.preventDefault();
            if (refBad) return;
            start(async () => {
              setError(null);
              const r = linkToken
                ? await sayLinkPaidAction(linkToken, upiRef)
                : await sayPaidAction(order.id, upiRef);
              if (r.ok) router.refresh();
              else setError(errorMessage(locale, r.code));
            });
          }}
        >
          <b className="text-lead">{t(locale, "upay.after")}</b>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{t(locale, "upay.ref")}</span>
            <input
              inputMode="numeric"
              autoComplete="off"
              maxLength={14}
              value={upiRef}
              onChange={(e) => setUpiRef(e.target.value)}
              data-testid="upi-ref"
              placeholder={t(locale, "upay.refPlaceholder")}
              className="h-11 rounded-control border border-line-input px-3"
            />
          </label>
          <span className={`text-small ${refBad ? "text-danger" : "text-ink-muted"}`}>
            {refBad ? t(locale, "upay.refInvalid") : t(locale, "upay.refHelp", { name })}
          </span>
          {error && (
            <p role="alert" className="text-danger">
              {error}
            </p>
          )}
          <button
            type="submit"
            disabled={pending || refBad}
            data-testid="upi-paid"
            className={primary}
          >
            <Icon name="check" size={18} />
            {t(locale, "upay.paid")}
          </button>
        </form>
      </div>

      <div className="hidden flex-col gap-3 md:flex">
        {qrBlock(true, "upi-qr-desktop")}
        <CopyButton
          text={order.upi_id}
          label={t(locale, "upay.copyId")}
          locale={locale}
          testId="upi-copy-id-desktop"
        />
      </div>
    </div>
  );
}
