import type { InputHTMLAttributes, ReactNode } from "react";
import { Icon, type IconName } from "@/components/icons";
import { keepRefs } from "@/components/RefText";

/**
 * Small building blocks for owner console pages (tokens only). Look (Srini, owner experience pass 2026-12-07,
 * item 5; docs/design/README.md "Owner console styling"): sections are soft panels (surface-subtle, 24px radius,
 * no border) on the white page; money figures are large with quiet labels; icons sit on a coral tile; the one
 * key action of a page is coral (`btn.brand`).
 */

/** A line icon on the brand's coral tile, as on the public home page's trust strip. */
export function IconTile({ name, size = "md" }: { name: IconName; size?: "sm" | "md" }) {
  return (
    <span
      aria-hidden
      className={`inline-flex shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent-text ${
        size === "sm" ? "size-8" : "size-10"
      }`}
    >
      <Icon name={name} size={size === "sm" ? 18 : 20} />
    </span>
  );
}
export function PageHeader({
  title,
  sub,
  actions,
}: {
  title: string;
  sub?: ReactNode;
  actions?: ReactNode;
}) {
  return (
    <div className="flex flex-wrap items-end justify-between gap-3">
      <div className="min-w-0">
        <h1 className="type-h2">{title}</h1>
        {sub && <p className="text-ink-muted">{sub}</p>}
      </div>
      {actions && <div className="flex flex-wrap gap-2">{actions}</div>}
    </div>
  );
}

/** A section of a page: a soft panel without a border. */
export const panel = "rounded-panel bg-surface-subtle p-4 sm:p-6";

export function Card({
  title,
  actions,
  children,
  id,
  icon,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
  /** A brand-tinted icon before the title. */
  icon?: IconName;
}) {
  return (
    <section id={id} aria-label={title} className={`flex flex-col gap-3 ${panel}`}>
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title && (
            <h2 className="flex items-center gap-3 type-h3">
              {icon && <IconTile name={icon} size="sm" />}
              {title}
            </h2>
          )}
          {/* Links in the header row are 44px tap targets (phones). */}
          <div className="flex items-center gap-2 [&_a]:inline-flex [&_a]:min-h-11 [&_a]:items-center">
            {actions}
          </div>
        </div>
      )}
      {children}
    </section>
  );
}

/**
 * A figure: a quiet label, the number large (heading font, tabular), then the detail. `size="md"` for a value
 * that is two lines (money in and out).
 */
export function Kpi({
  label,
  value,
  detail,
  tone,
  icon,
  size = "lg",
  testId,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "ok" | "warn" | "danger";
  icon?: IconName;
  size?: "lg" | "md";
  testId?: string;
}) {
  const color =
    tone === "ok"
      ? "text-available"
      : tone === "warn"
        ? "text-warn-text"
        : tone === "danger"
          ? "text-danger"
          : "text-ink";
  return (
    <div data-testid={testId} className={`flex flex-col gap-1 ${panel}`}>
      <span className="flex items-center gap-2 text-small font-medium text-ink-muted">
        {icon && <IconTile name={icon} size="sm" />}
        {label}
      </span>
      <b className={`tabular-nums ${size === "lg" ? "type-h2" : "type-h3"} ${color}`}>{value}</b>
      {detail && <span className="text-small text-ink-muted">{keepRefs(detail)}</span>}
    </div>
  );
}

export const btn = {
  /** The one key action of a page (Record rent): coral, white text (5.9:1). */
  brand:
    "inline-flex h-11 items-center justify-center gap-2 rounded-chip bg-accent-text px-5 font-semibold text-surface no-underline hover:bg-accent-hover hover:text-surface disabled:opacity-60",
  primary:
    "inline-flex h-11 items-center justify-center rounded-chip bg-ink px-4 font-semibold text-surface no-underline hover:text-surface disabled:opacity-60 hover:bg-ink-hover",
  secondary:
    "inline-flex h-11 items-center justify-center rounded-chip border border-line-input bg-surface px-4 text-ink no-underline disabled:opacity-60",
  danger:
    "inline-flex h-11 items-center justify-center rounded-chip bg-danger px-4 font-semibold text-surface disabled:opacity-60",
};

export const input = "h-11 w-full rounded-control border border-line-input bg-surface px-3";

/**
 * An input with a fixed prefix ("+91") inside the field border, like the tenant login's mobile field
 * (components/auth/fields.tsx). Put it inside a <label> for its name.
 */
export function PrefixedInput({
  prefix,
  ...props
}: { prefix: string } & InputHTMLAttributes<HTMLInputElement>) {
  return (
    <span
      className={`flex h-11 w-full items-stretch overflow-hidden rounded-control border border-line-input focus-within:outline-2 focus-within:outline-offset-2 focus-within:outline-focus ${
        props.disabled ? "bg-surface-subtle" : "bg-surface"
      }`}
    >
      <span className="flex items-center border-r border-line px-3 font-medium text-ink">
        {prefix}
      </span>
      <input {...props} className="min-w-0 flex-1 bg-transparent px-3 text-ink outline-none" />
    </span>
  );
}

export function Alert({
  tone = "info",
  children,
}: {
  tone?: "info" | "warn" | "error" | "ok";
  children: ReactNode;
}) {
  const cls = {
    info: "bg-surface-subtle text-ink-hover",
    warn: "bg-warn-bg text-warn-text",
    error: "bg-danger-bg text-danger",
    ok: "bg-surface-subtle text-available",
  }[tone];
  return (
    // A div, not a p: callers put paragraphs and lists inside (a <p> there breaks hydration).
    <div role={tone === "error" ? "alert" : "status"} className={`rounded-card px-3 py-2 ${cls}`}>
      {children}
    </div>
  );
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
    <div className="flex flex-col items-start gap-3 rounded-panel bg-surface-subtle p-5 sm:p-6">
      <p className="text-ink-muted">{text}</p>
      {action}
    </div>
  );
}
