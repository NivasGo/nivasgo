import { listExpenseClaims, type ExpenseClaim } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { approveClaimAction, rejectClaimAction } from "@/app/owner/book/actions";
import { Select } from "@/components/ui/Select";
import { BookNav, ScopeSwitch } from "@/components/owner/BookNav";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, EmptyState, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { categoryText, dayText, methodText } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "claims.title"), robots: { index: false, follow: false } };
}

const STATUSES = ["submitted", "approved", "rejected", "all"] as const;
type Status = (typeof STATUSES)[number];
const STATUS_LABEL: Record<Status, MessageKey> = {
  submitted: "claims.filter.waiting",
  approved: "claims.status.approved",
  rejected: "claims.status.rejected",
  all: "claims.filter.all",
};

function claimTitle(locale: Locale, c: ExpenseClaim): string {
  const what = categoryText(locale, c.category_key, c.category_name);
  return c.vendor ? `${what} · ${c.vendor}` : what;
}

/**
 * Expense claims (docs/adr/0032 §2): what staff and wardens paid out of pocket, for one property or all of the
 * owner's properties (each row names its property), filtered by status, 20 at a time (cursor). Approving writes
 * the expense to the book on the day it was spent; rejecting needs a reason that the person who sent it sees. A
 * claim's receipt photo shows as a thumbnail; it loads through /owner/files/{id}, which asks the API (checked,
 * audit-logged, a link valid for at most 5 minutes) every time (daily-ops follow-ups 2026-12-08).
 */
export default async function BookClaimsPage({
  searchParams,
}: {
  searchParams: Promise<Record<string, string | undefined>>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book/claims");
  if (!ctx.isOwner) redirect(ctx.canManage ? "/owner/book" : "/owner/beds");
  const sp = await searchParams;
  const p = ctx.property;
  const all = sp.all === "1" || !p;
  const status: Status = (STATUSES as readonly string[]).includes(sp.status ?? "")
    ? (sp.status as Status)
    : "submitted";
  const cursor = sp.cursor && /^[\w.-]{1,400}$/.test(sp.cursor) ? sp.cursor : undefined;
  const operatorId = p?.operator_id ?? "";
  const { data } =
    ctx.properties.length > 0
      ? await listExpenseClaims({
          client: await sessionClient(WEB_SESSION),
          headers: operatorId ? { "x-operator-id": operatorId } : undefined,
          query: { property_id: all ? undefined : p?.id, status, limit: 20, cursor },
        })
      : { data: undefined };
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const doneText =
    sp.done === "approved" && sp.ref && /^MB-[A-Z0-9]{6}$/.test(sp.ref)
      ? t(locale, "claims.approved", { ref: sp.ref })
      : sp.done === "rejected"
        ? t(locale, "claims.rejectedDone")
        : null;
  const href = (q: Record<string, string>) => {
    const qs = new URLSearchParams({ ...(all ? { all: "1" } : {}), ...q }).toString();
    return qs ? `/owner/book/claims?${qs}` : "/owner/book/claims";
  };
  const nextHref = data?.next_cursor ? href({ status, cursor: data.next_cursor }) : null;
  const keep = (
    <>
      {all && <input type="hidden" name="all" value="1" />}
      <input type="hidden" name="status" value={status} />
    </>
  );

  const receipt = (c: ExpenseClaim) =>
    c.receipt_upload_id && (
      <a
        href={`/owner/files/${c.receipt_upload_id}`}
        target="_blank"
        rel="noreferrer"
        className="flex min-h-11 items-center gap-3 self-start rounded-card bg-surface-subtle p-2 text-small no-underline"
        data-testid={`claim-receipt-${c.ref}`}
      >
        {/* eslint-disable-next-line @next/next/no-img-element -- a private file behind a redirect (≤ 5-minute link) */}
        <img
          src={`/owner/files/${c.receipt_upload_id}`}
          alt={t(locale, "claims.receiptAlt", { ref: c.ref })}
          width={64}
          height={80}
          loading="lazy"
          referrerPolicy="no-referrer"
          className="h-20 w-16 rounded-control bg-surface object-cover"
        />
        <span className="flex flex-col">
          <span className="font-semibold text-ink">{t(locale, "claims.openReceipt")}</span>
          <span className="text-ink-muted">{t(locale, "claims.receiptPrivate")}</span>
        </span>
      </a>
    );

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader
        title={t(locale, "claims.title")}
        sub={all ? t(locale, "book.allProperties") : p?.name}
      />
      {doneText && <Alert tone="ok">{doneText}</Alert>}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      <BookNav locale={locale} active="claims" isOwner={ctx.isOwner} />
      {ctx.properties.length > 1 && (
        <ScopeSwitch
          locale={locale}
          href={`/owner/book/claims?status=${status}`}
          all={all}
          propertyName={p?.name}
        />
      )}
      <nav aria-label={t(locale, "claims.filterLabel")}>
        <ul className="flex flex-wrap gap-2">
          {STATUSES.map((st) => (
            <li key={st}>
              <Link
                href={href({ status: st })}
                aria-current={st === status ? "true" : undefined}
                className={`inline-flex min-h-11 items-center rounded-chip px-3 text-small no-underline ${
                  st === status
                    ? "bg-ink font-semibold text-surface hover:text-surface"
                    : "bg-surface-subtle text-ink hover:bg-accent-tint"
                }`}
              >
                {t(locale, STATUS_LABEL[st])}
              </Link>
            </li>
          ))}
        </ul>
      </nav>
      {ctx.properties.length === 0 ? (
        <Alert tone="info">{t(locale, "book.form.noProperty")}</Alert>
      ) : !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <Card title={t(locale, "claims.title")}>
          <p className="text-small text-ink-muted">{t(locale, "claims.help")}</p>
          {data.items.length === 0 ? (
            <EmptyState
              text={t(locale, status === "submitted" ? "claims.none" : "claims.noneHere")}
            />
          ) : (
            <ul className="flex flex-col divide-y divide-line" data-testid="claims-list">
              {data.items.map((c) => (
                <li key={c.id} className="flex flex-col gap-3 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="flex min-w-0 flex-col gap-1">
                      <b className="break-words">{claimTitle(locale, c)}</b>
                      {all && <span className="break-words text-small">{c.property}</span>}
                      <span className="break-words text-small text-ink-muted">
                        {t(locale, "claims.by", {
                          name: c.submitted_by ?? "",
                          date: dayText(locale, c.spent_on),
                        })}{" "}
                        · {c.ref}
                        {c.status === "approved" &&
                          ` · ${t(locale, "claims.approvedAs", { ref: c.entry_ref ?? "" })}`}
                        {c.status === "rejected" &&
                          ` · ${t(locale, "claims.rejectedWhy", { reason: c.reason ?? "" })}`}
                      </span>
                      {c.note && <span className="break-words text-small">{c.note}</span>}
                      <span>
                        <StatusPill
                          tone={
                            c.status === "submitted"
                              ? "pending"
                              : c.status === "approved"
                                ? "available"
                                : "issue"
                          }
                        >
                          {t(locale, `claims.status.${c.status}`)}
                        </StatusPill>
                      </span>
                    </span>
                    <b className="tabular-nums">{formatPaise(c.amount_paise)}</b>
                  </div>
                  {receipt(c)}
                  {c.status === "submitted" && (
                    <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                      <form
                        action={approveClaimAction.bind(null, operatorId, c.id)}
                        className="flex flex-col gap-2 sm:flex-row sm:items-end"
                      >
                        {keep}
                        <label className="flex flex-col gap-1 text-small">
                          {t(locale, "claims.paidBack")}
                          <Select
                            name="method"
                            className={input}
                            defaultValue="cash"
                            locale={locale}
                            label={t(locale, "claims.paidBack")}
                            options={(["cash", "upi", "bank", "card"] as const).map((m) => ({
                              value: m,
                              label: methodText(locale, m),
                            }))}
                          />
                        </label>
                        <button type="submit" className={`${btn.primary} self-start`}>
                          {t(locale, "claims.approve")}
                        </button>
                      </form>
                      <form
                        action={rejectClaimAction.bind(null, operatorId, c.id)}
                        className="flex flex-col gap-2 sm:flex-1 sm:flex-row sm:items-end"
                      >
                        {keep}
                        <label className="flex flex-col gap-1 text-small sm:flex-1">
                          {t(locale, "claims.rejectReason")}
                          <input
                            name="reason"
                            required
                            minLength={5}
                            maxLength={300}
                            className={input}
                          />
                        </label>
                        <button type="submit" className={`${btn.secondary} self-start`}>
                          {t(locale, "claims.reject")}
                        </button>
                      </form>
                    </div>
                  )}
                </li>
              ))}
            </ul>
          )}
          {nextHref && (
            <Link href={nextHref} className={`${btn.secondary} self-start`}>
              {t(locale, "claims.more")}
            </Link>
          )}
        </Card>
      )}
    </OwnerShell>
  );
}
