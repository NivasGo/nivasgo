import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";

export type BookTab = "book" | "deposits" | "cash" | "bills" | "claims" | "categories" | "reports";

const TABS: { id: BookTab; href: string; label: MessageKey; owner?: boolean }[] = [
  { id: "book", href: "/owner/book", label: "book.tab.book" },
  { id: "deposits", href: "/owner/book/deposits", label: "book.tab.deposits" },
  { id: "cash", href: "/owner/book/cash", label: "book.tab.cash" },
  { id: "bills", href: "/owner/book/bills", label: "book.tab.bills" },
  { id: "claims", href: "/owner/book/claims", label: "claims.tab", owner: true },
  { id: "categories", href: "/owner/book/categories", label: "book.tab.categories", owner: true },
  { id: "reports", href: "/owner/book/reports", label: "book.tab.reports", owner: true },
];

/** The Income & expenses sections, as a wrapping row of 44px links (owner-only ones hidden for wardens). */
export function BookNav({
  locale,
  active,
  isOwner,
}: {
  locale: Locale;
  active: BookTab;
  isOwner: boolean;
}) {
  return (
    <nav aria-label={t(locale, "book.title")}>
      <ul className="flex flex-wrap gap-2">
        {TABS.filter((tab) => !tab.owner || isOwner).map((tab) => (
          <li key={tab.id}>
            <Link
              href={tab.href}
              aria-current={active === tab.id ? "page" : undefined}
              className={`inline-flex min-h-11 items-center rounded-chip border px-3 text-small no-underline ${
                active === tab.id
                  ? "border-ink bg-ink font-semibold text-surface hover:text-surface"
                  : "border-transparent bg-surface-subtle text-ink hover:bg-accent-tint"
              }`}
            >
              {t(locale, tab.label)}
            </Link>
          </li>
        ))}
      </ul>
    </nav>
  );
}

/** "This property / All properties" switch for views that can show every property. */
export function ScopeSwitch({
  locale,
  href,
  all,
  propertyName,
}: {
  locale: Locale;
  href: string;
  all: boolean;
  propertyName: string | undefined;
}) {
  const sep = href.includes("?") ? "&" : "?";
  const item = (on: boolean, to: string, label: string) => (
    <Link
      href={to}
      aria-current={on ? "true" : undefined}
      className={`inline-flex min-h-11 items-center rounded-chip px-3 text-small no-underline ${
        on ? "bg-surface font-semibold text-ink" : "text-ink-muted hover:text-ink"
      }`}
    >
      {label}
    </Link>
  );
  return (
    <div className="flex flex-wrap items-center gap-1 self-start rounded-chip bg-surface-subtle p-1">
      {propertyName && item(!all, href, propertyName)}
      {item(all, `${href}${sep}all=1`, t(locale, "book.allProperties"))}
    </div>
  );
}
