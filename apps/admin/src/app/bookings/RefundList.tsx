import type { RefundEscalation } from "@nivasgo/api-client";
import { formatDayMonth, formatPaise, t, type Locale } from "@nivasgo/i18n";
import Link from "next/link";
import { Card, StatusPill, btn, when } from "@/components/ui";

/**
 * Overdue UPI refunds (design 10, approved in PR 209): a table from 1280px, cards on phones. "Clear" opens the clear
 * sheet below the list (`?clear=<id>`); a refund the owner never recorded is recorded by clearing it.
 */
export function RefundList({
  locale,
  items,
  hrefClear,
}: {
  locale: Locale;
  items: RefundEscalation[];
  hrefClear: (id: string) => string;
}) {
  const due = (x: RefundEscalation) =>
    t(locale, "admin.bk.refund.detail", {
      date: formatDayMonth(locale, x.due_since.slice(0, 10)),
      when: when(locale, x.escalated_at),
    });
  const status = (x: RefundEscalation) =>
    x.refunded && x.refund_ref ? (
      <StatusPill tone="available">
        {t(
          locale,
          x.refund_recorded_by_support ? "admin.bk.refund.bySupport" : "admin.bk.refund.refunded",
          { ref: x.refund_ref },
        )}
      </StatusPill>
    ) : (
      <StatusPill tone="issue">{t(locale, "admin.bk.refund.notRefunded")}</StatusPill>
    );
  const action = (x: RefundEscalation) =>
    x.cleared_at ? null : (
      <Link
        href={hrefClear(x.id)}
        className={`${btn.secondary} inline-flex items-center whitespace-nowrap no-underline`}
      >
        {t(locale, "admin.bk.refund.clear")}
      </Link>
    );
  const resolution = (x: RefundEscalation) =>
    x.clear_reason && (
      <p className="rounded-card bg-surface-subtle p-3">
        <b>{t(locale, "admin.bk.resolution")}</b> {x.clear_reason}
      </p>
    );
  return (
    <>
      <Card className="hidden xl:flex">
        <table className="w-full border-collapse text-left">
          <thead className="text-small text-ink-muted">
            <tr>
              {(
                [
                  "admin.bk.refund.payment",
                  "admin.bk.refund.amount",
                  "admin.bk.refund.operator",
                  "admin.bk.refund.payer",
                  "admin.bk.refund.dueSince",
                  "admin.bk.refund.status",
                ] as const
              ).map((k) => (
                <th key={k} className="py-2 pr-3 font-semibold">
                  {t(locale, k)}
                </th>
              ))}
              <th className="py-2" aria-hidden />
            </tr>
          </thead>
          <tbody>
            {items.map((x) => (
              <tr key={x.id} className="border-t border-line align-top">
                <td className="py-3 pr-3">
                  <b>{x.payment_ref}</b>
                  <br />
                  <span className="text-small text-ink-muted">{x.booking_ref}</span>
                </td>
                <td className="py-3 pr-3">{formatPaise(x.amount_paise)}</td>
                <td className="py-3 pr-3">
                  {x.operator_name}
                  <br />
                  <span className="text-small text-ink-muted">{x.property_name}</span>
                </td>
                <td className="py-3 pr-3">{x.payer_first_name ?? "—"}</td>
                <td className="py-3 pr-3 text-small">{due(x)}</td>
                <td className="py-3 pr-3">
                  {status(x)}
                  {x.clear_reason && (
                    <p className="pt-2 text-small text-ink-muted">{x.clear_reason}</p>
                  )}
                </td>
                <td className="py-3">{action(x)}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </Card>
      <ul className="flex flex-col gap-3 xl:hidden">
        {items.map((x) => (
          <li key={x.id}>
            <Card>
              <p className="font-semibold">
                {formatPaise(x.amount_paise)} · {x.operator_name} · {x.property_name}
              </p>
              <p>{status(x)}</p>
              <p className="text-small text-ink-muted">
                {[x.payment_ref, x.booking_ref, x.payer_first_name].filter(Boolean).join(" · ")}
              </p>
              <p className="text-small text-ink-muted">{due(x)}</p>
              {resolution(x)}
              {action(x) && <div>{action(x)}</div>}
            </Card>
          </li>
        ))}
      </ul>
    </>
  );
}
