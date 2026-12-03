import type { ReactNode } from "react";

/** Small building blocks for owner console pages (tokens only). */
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

export function Card({
  title,
  actions,
  children,
  id,
}: {
  title?: string;
  actions?: ReactNode;
  children: ReactNode;
  id?: string;
}) {
  return (
    <section
      id={id}
      aria-label={title}
      className="flex flex-col gap-3 rounded-card border border-line bg-surface p-4 sm:p-5"
    >
      {(title || actions) && (
        <div className="flex flex-wrap items-center justify-between gap-2">
          {title && <h2 className="type-h3">{title}</h2>}
          {actions}
        </div>
      )}
      {children}
    </section>
  );
}

export function Kpi({
  label,
  value,
  detail,
  tone,
}: {
  label: string;
  value: ReactNode;
  detail?: ReactNode;
  tone?: "ok" | "warn";
}) {
  return (
    <div className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4">
      <span className="text-small text-ink-muted">{label}</span>
      <b
        className={`type-h3 ${tone === "ok" ? "text-available" : tone === "warn" ? "text-warn-text" : ""}`}
      >
        {value}
      </b>
      {detail && <span className="text-small text-ink-muted">{detail}</span>}
    </div>
  );
}

export const btn = {
  primary:
    "inline-flex h-11 items-center justify-center rounded-chip bg-ink px-4 font-semibold text-surface no-underline hover:text-surface disabled:opacity-60 hover:bg-ink-hover",
  secondary:
    "inline-flex h-11 items-center justify-center rounded-chip border border-line-input bg-surface px-4 text-ink no-underline disabled:opacity-60",
  danger:
    "inline-flex h-11 items-center justify-center rounded-chip bg-danger px-4 font-semibold text-surface disabled:opacity-60",
};

export const input = "h-11 w-full rounded-control border border-line-input bg-surface px-3";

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
    error: "bg-warn-bg text-danger",
    ok: "bg-surface-subtle text-available",
  }[tone];
  return (
    <p role={tone === "error" ? "alert" : "status"} className={`rounded-card px-3 py-2 ${cls}`}>
      {children}
    </p>
  );
}
