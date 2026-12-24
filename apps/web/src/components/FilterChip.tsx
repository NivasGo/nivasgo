import Link from "next/link";
import type { MouseEvent, ReactNode } from "react";

/** A small down chevron: only on chips that open a menu or sheet. */
export function Chevron({ open = false }: { open?: boolean }) {
  return (
    <svg
      width="12"
      height="12"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2.5"
      strokeLinecap="round"
      strokeLinejoin="round"
      className={open ? "rotate-180" : ""}
    >
      <path d="m6 9 6 6 6-6" />
    </svg>
  );
}

type Common = {
  label: string;
  /** How many choices are set: the chip is filled and reads "Label · 2". */
  count?: number;
  /** Filled even without a count (a toggle that is on). */
  selected?: boolean;
  /** A chevron: only when the chip opens a menu or a sheet. */
  chevron?: boolean;
  /** "More filters", "Show map": paler, no border. */
  secondary?: boolean;
  icon?: ReactNode;
  title?: string;
  className?: string;
};

type Props =
  | (Common & { href: string; onClick?: never })
  | (Common & {
      href?: never;
      onClick?: (e: MouseEvent<HTMLButtonElement>) => void;
      expanded?: boolean;
      controls?: string;
      /** One of a group of choices (the property types on the home card). */
      radio?: boolean;
      testId?: string;
    });

/**
 * The filter chip (docs/design/README.md "Search bar, chips and fields"): a compact pill in regular weight with a
 * thin border; filled ink with a count when something is chosen ("Budget · 1"); a chevron only when it opens a
 * menu or sheet. Its look is the `filter-chip` utility (packages/ui-tokens): the 44px touch target is an invisible
 * pseudo-element around the 36px pill, never visual size. A link when it has an href, else a button.
 */
export function FilterChip(props: Props) {
  const { label, count, selected, chevron, secondary, icon, title, className = "" } = props;
  const on = (count ?? 0) > 0 || !!selected;
  const body = (
    <>
      {icon}
      <span>{count ? `${label} · ${count}` : label}</span>
      {chevron && <Chevron open={"expanded" in props && !!props.expanded} />}
    </>
  );
  const common = {
    className: `filter-chip ${className}`,
    "data-selected": on || undefined,
    "data-secondary": (secondary && !on) || undefined,
    title,
  };
  if (props.href !== undefined) {
    return (
      <Link href={props.href} {...common}>
        {body}
      </Link>
    );
  }
  return (
    <button
      type="button"
      onClick={props.onClick}
      role={props.radio ? "radio" : undefined}
      aria-checked={props.radio ? on : undefined}
      aria-expanded={chevron ? !!props.expanded : undefined}
      aria-controls={props.controls}
      data-testid={props.testId}
      {...common}
    >
      {body}
    </button>
  );
}
