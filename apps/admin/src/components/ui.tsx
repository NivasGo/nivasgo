import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";

export const btn = {
  primary: "h-11 rounded-chip bg-ink px-4 font-semibold text-surface hover:bg-ink-hover",
  secondary: "h-11 rounded-chip border border-line-input bg-surface px-4",
  danger: "h-11 rounded-chip border border-danger bg-surface px-4 text-danger",
};
export const input = "h-11 min-w-0 rounded-control border border-line-input bg-surface px-3";

/** Link tabs (state lives in the URL, so every view can be shared and reloaded). */
export function Tabs({
  locale,
  label,
  tabs,
  current,
}: {
  locale: Locale;
  label: string;
  tabs: { href: string; key: string; text: MessageKey; count?: number }[];
  current: string;
}) {
  return (
    <nav aria-label={label} className="flex flex-wrap gap-2">
      {tabs.map((tab) => (
        <Link
          key={tab.key}
          href={tab.href}
          aria-current={current === tab.key ? "page" : undefined}
          className={`flex min-h-11 items-center rounded-chip border px-4 no-underline ${
            current === tab.key ? "border-ink bg-surface-subtle font-semibold" : "border-line-input"
          }`}
        >
          {t(locale, tab.text)}
          {tab.count != null && ` · ${tab.count}`}
        </Link>
      ))}
    </nav>
  );
}

/** A required reason (shown to the person affected) plus a submit button. */
export function ReasonForm({
  action,
  locale,
  label,
  button,
  danger = true,
  name = "reason",
}: {
  action: (formData: FormData) => Promise<void>;
  locale: Locale;
  label: MessageKey;
  button: MessageKey;
  danger?: boolean;
  name?: string;
}) {
  return (
    <form action={action} className="flex min-w-0 flex-1 flex-wrap gap-2">
      <input
        name={name}
        required
        minLength={5}
        maxLength={300}
        placeholder={t(locale, label)}
        aria-label={t(locale, label)}
        // 16rem fits the longest reason label; on a phone the button wraps below instead of squeezing it.
        className={`${input} min-w-0 flex-1 basis-64`}
      />
      <button type="submit" className={danger ? btn.danger : btn.primary}>
        {t(locale, button)}
      </button>
    </form>
  );
}

export function Card({ children, className = "" }: { children: ReactNode; className?: string }) {
  return (
    <section
      className={`flex flex-col gap-2 rounded-card border border-line bg-surface p-4 ${className}`}
    >
      {children}
    </section>
  );
}

export function Stat({ label, value, href }: { label: string; value: ReactNode; href?: string }) {
  const body = (
    <>
      <span className="text-small text-ink-muted">{label}</span>
      {/* mt-auto: values sit on one line across a row of tiles, however many lines the labels take. */}
      <b className="mt-auto type-h3 tabular-nums">{value}</b>
    </>
  );
  const cls = "flex min-h-11 flex-col gap-1 rounded-card border border-line bg-surface p-4";
  return href ? (
    <Link href={href} className={`${cls} text-ink no-underline hover:border-ink`}>
      {body}
    </Link>
  ) : (
    <div className={cls}>{body}</div>
  );
}

export function Empty({ locale }: { locale: Locale }) {
  return <p className="text-ink-muted">{t(locale, "admin.nothingHere")}</p>;
}

/** "Older →" link for cursor pagination. */
export function Pager({ locale, href }: { locale: Locale; href: string | null }) {
  return href ? (
    <Link href={href} className="flex min-h-11 items-center self-start font-semibold">
      {t(locale, "admin.older")} →
    </Link>
  ) : null;
}

/** "Wed, 2 Dec, 6:00 PM" in IST. */
export function when(iso: string | null | undefined): string {
  if (!iso) return "—";
  return new Intl.DateTimeFormat("en-IN", {
    weekday: "short",
    day: "numeric",
    month: "short",
    hour: "numeric",
    minute: "2-digit",
    timeZone: "Asia/Kolkata",
  }).format(new Date(iso));
}

/** Adds query params to a path (skipping empty values). */
export function withQuery(path: string, params: Record<string, string | null | undefined>): string {
  const q = new URLSearchParams();
  for (const [k, v] of Object.entries(params)) if (v) q.set(k, v);
  const s = q.toString();
  return s ? `${path}?${s}` : path;
}

/**
 * A status as a pill: a dot and a text label, never colour alone. available = green; pending = amber
 * (warn dot, text in warn-text for 4.5:1); issue = danger; neutral = grey (green only for availability).
 */
export function StatusPill({
  tone,
  children,
}: {
  tone: "available" | "pending" | "issue" | "neutral";
  children: ReactNode;
}) {
  const cls = {
    available: "bg-available-bg text-available",
    pending: "bg-warn-bg text-warn-text",
    issue: "bg-danger-bg text-danger",
    neutral: "bg-surface-subtle text-ink-muted",
  }[tone];
  const dot = {
    available: "bg-available",
    pending: "bg-warn",
    issue: "bg-danger",
    neutral: "bg-ink-subtle",
  }[tone];
  return (
    <span
      className={`inline-flex items-center gap-1.5 whitespace-nowrap rounded-chip px-2.5 py-0.5 text-label ${cls}`}
    >
      <span aria-hidden className={`size-1.5 rounded-full ${dot}`} />
      {children}
    </span>
  );
}

/** An empty list: one line saying why, and the next thing to do. */
export function EmptyState({ text, action }: { text: string; action?: ReactNode }) {
  return (
    <div className="flex flex-col items-start gap-3 rounded-card border border-dashed border-line-input bg-surface p-5">
      <p className="text-ink-muted">{text}</p>
      {action}
    </div>
  );
}
