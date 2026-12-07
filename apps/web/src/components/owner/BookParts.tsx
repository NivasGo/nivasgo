import type { BookRow } from "@nivasgo/api-client";
import { formatPaise, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { StatusPill, btn, input } from "@/components/owner/ui";
import { categoryText, methodText, shortDay } from "@/lib/book";
import { DateField } from "@/components/DateField";

/** Pieces shared by the Income & expenses pages (docs/adr/0032). */

function signed(row: BookRow): string {
  return `${row.direction === "in" ? "+" : "−"}${formatPaise(row.amount_paise)}`;
}

/** Where a row opens: a book entry's page, or the receipt PDF of rent-ledger money. */
function rowHref(row: BookRow, locale: Locale): string | null {
  if (row.source === "book") return `/owner/book/entries/${row.source_id}`;
  if (row.document_number && /^\d+$/.test(row.source_id)) {
    return `/owner/documents/${row.source_id}?language=${locale === "te" ? "te" : "en"}`;
  }
  return null;
}

export function BookRowItem({ row, locale, all }: { row: BookRow; locale: Locale; all: boolean }) {
  const href = rowHref(row, locale);
  const detail = [row.vendor, row.note].filter(Boolean).join(" · ");
  const body = (
    <>
      <span className="flex min-w-0 flex-col gap-1">
        <b className="break-words">{categoryText(locale, row.category_key, row.category_name)}</b>
        {detail && <span className="break-words text-small text-ink-muted">{detail}</span>}
        <span className="flex flex-wrap items-center gap-x-2 gap-y-1 text-small text-ink-muted">
          <span>{shortDay(row.entry_date)}</span>
          <span className="tabular-nums">{row.ref}</span>
          <span>{methodText(locale, row.method)}</span>
          {all && <span>{row.property}</span>}
        </span>
        {row.balance_after_paise !== null && row.balance_after_paise !== undefined && (
          <span className="text-small tabular-nums text-ink-muted">
            {t(locale, "book.balanceAfter", {
              account: t(locale, row.account === "cash" ? "book.cash" : "book.bank"),
              amount: formatPaise(row.balance_after_paise),
            })}
          </span>
        )}
        {(row.source !== "book" || !row.in_profit || row.receipt_upload_id) && (
          <span className="flex flex-wrap gap-1">
            {row.source !== "book" && (
              <StatusPill tone="neutral">{t(locale, "book.fromLedger")}</StatusPill>
            )}
            {!row.in_profit && (
              <StatusPill tone="neutral">{t(locale, "book.notInProfit")}</StatusPill>
            )}
            {row.receipt_upload_id && (
              <StatusPill tone="neutral">{t(locale, "book.hasReceipt")}</StatusPill>
            )}
          </span>
        )}
      </span>
      <b className="shrink-0 text-right tabular-nums">{signed(row)}</b>
    </>
  );
  const cls = "flex items-start justify-between gap-3 py-3 text-ink no-underline";
  return (
    <li>
      {href ? (
        <Link href={href} className={`${cls} min-h-11 hover:bg-surface-subtle`}>
          {body}
        </Link>
      ) : (
        <div className={cls}>{body}</div>
      )}
    </li>
  );
}

/** Period chips (Today / This month / Last month) and a from-to range, as a GET form. */
export function PeriodPicker({
  locale,
  base,
  period,
  start,
  end,
  keep,
}: {
  locale: Locale;
  base: string;
  period: string;
  start: string;
  end: string;
  keep?: Record<string, string>;
}) {
  const q = new URLSearchParams(keep);
  const href = (p: string) => {
    const s = new URLSearchParams(q);
    s.set("period", p);
    return `${base}?${s.toString()}`;
  };
  return (
    <div className="flex flex-col gap-3">
      <div className="flex flex-wrap gap-2">
        {(["today", "month", "last"] as const).map((p) => (
          <Link
            key={p}
            href={href(p)}
            aria-current={period === p ? "true" : undefined}
            className={`inline-flex min-h-11 items-center rounded-chip border px-3 text-small no-underline ${
              period === p
                ? "border-ink bg-ink font-semibold text-surface hover:text-surface"
                : "border-transparent bg-surface-subtle text-ink hover:bg-accent-tint"
            }`}
          >
            {t(locale, `book.period.${p}`)}
          </Link>
        ))}
      </div>
      <form method="get" action={base} className="flex flex-wrap items-end gap-2">
        {Object.entries(keep ?? {}).map(([k, v]) => (
          <input key={k} type="hidden" name={k} value={v} />
        ))}
        <input type="hidden" name="period" value="range" />
        <label className="flex flex-col gap-1 text-small">
          {t(locale, "book.from")}
          <DateField locale={locale} name="from" defaultValue={start} className={`${input} w-40`} />
        </label>
        <label className="flex flex-col gap-1 text-small">
          {t(locale, "book.to")}
          <DateField locale={locale} name="to" defaultValue={end} className={`${input} w-40`} />
        </label>
        <button type="submit" className={btn.secondary}>
          {t(locale, "book.show")}
        </button>
      </form>
    </div>
  );
}
