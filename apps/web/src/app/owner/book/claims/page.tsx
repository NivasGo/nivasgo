import { listExpenseClaims, type ExpenseClaim } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type Locale } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { approveClaimAction, rejectClaimAction } from "@/app/owner/book/actions";
import { BookNav } from "@/components/owner/BookNav";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, EmptyState, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { categoryText, dayText, methodText } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "claims.title"), robots: { index: false, follow: false } };
}

function claimTitle(locale: Locale, c: ExpenseClaim): string {
  const what = categoryText(locale, c.category_key, c.category_name);
  return c.vendor ? `${what} · ${c.vendor}` : what;
}

/**
 * Expense claims to approve (docs/adr/0032 §2): what staff and wardens paid out of pocket. Approving writes the
 * expense to the book on the day it was spent; rejecting needs a reason that the person who sent it sees.
 */
export default async function BookClaimsPage({
  searchParams,
}: {
  searchParams: Promise<{ done?: string; error?: string; ref?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/book/claims");
  if (!ctx.isOwner) redirect(ctx.canManage ? "/owner/book" : "/owner/beds");
  const sp = await searchParams;
  const p = ctx.property;
  const operatorId = p?.operator_id ?? "";
  const { data } = p
    ? await listExpenseClaims({
        client: await sessionClient(WEB_SESSION),
        headers: operatorId ? { "x-operator-id": operatorId } : undefined,
        query: { property_id: p.id, status: "all" },
      })
    : { data: undefined };
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const open = (data ?? []).filter((c) => c.status === "submitted");
  const closed = (data ?? []).filter((c) => c.status !== "submitted").slice(0, 20);
  const doneText =
    sp.done === "approved" && sp.ref && /^MB-[A-Z0-9]{6}$/.test(sp.ref)
      ? t(locale, "claims.approved", { ref: sp.ref })
      : sp.done === "rejected"
        ? t(locale, "claims.rejectedDone")
        : null;

  const receipt = (c: ExpenseClaim) =>
    c.receipt_upload_id && (
      <a
        href={`/owner/files/${c.receipt_upload_id}`}
        target="_blank"
        rel="noreferrer"
        className={`${btn.secondary} self-start`}
      >
        {t(locale, "claims.viewReceipt")}
      </a>
    );

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader title={t(locale, "claims.title")} sub={p?.name} />
      {doneText && <Alert tone="ok">{doneText}</Alert>}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      <BookNav locale={locale} active="claims" isOwner={ctx.isOwner} />
      {!p ? (
        <Alert tone="info">{t(locale, "book.form.noProperty")}</Alert>
      ) : !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <Card title={t(locale, "claims.title")}>
          <p className="text-small text-ink-muted">{t(locale, "claims.help")}</p>
          {open.length === 0 ? (
            <EmptyState text={t(locale, "claims.none")} />
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {open.map((c) => (
                <li key={c.id} className="flex flex-col gap-3 py-3">
                  <div className="flex flex-wrap items-start justify-between gap-2">
                    <span className="flex min-w-0 flex-col gap-1">
                      <b className="break-words">{claimTitle(locale, c)}</b>
                      <span className="text-small text-ink-muted">
                        {t(locale, "claims.by", {
                          name: c.submitted_by ?? "",
                          date: dayText(c.spent_on),
                        })}{" "}
                        · {c.ref}
                      </span>
                      {c.note && <span className="break-words text-small">{c.note}</span>}
                      <span>
                        <StatusPill tone="pending">
                          {t(locale, "claims.status.submitted")}
                        </StatusPill>
                      </span>
                    </span>
                    <b className="tabular-nums">{formatPaise(c.amount_paise)}</b>
                  </div>
                  {receipt(c)}
                  <div className="flex flex-col gap-3 sm:flex-row sm:items-end">
                    <form
                      action={approveClaimAction.bind(null, operatorId, c.id)}
                      className="flex flex-col gap-2 sm:flex-row sm:items-end"
                    >
                      <label className="flex flex-col gap-1 text-small">
                        {t(locale, "claims.paidBack")}
                        <select name="method" className={input} defaultValue="cash">
                          {(["cash", "upi", "bank", "card"] as const).map((m) => (
                            <option key={m} value={m}>
                              {methodText(locale, m)}
                            </option>
                          ))}
                        </select>
                      </label>
                      <button type="submit" className={`${btn.primary} self-start`}>
                        {t(locale, "claims.approve")}
                      </button>
                    </form>
                    <form
                      action={rejectClaimAction.bind(null, operatorId, c.id)}
                      className="flex flex-col gap-2 sm:flex-1 sm:flex-row sm:items-end"
                    >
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
                </li>
              ))}
            </ul>
          )}
          {closed.length > 0 && (
            <>
              <h3 className="font-semibold">{t(locale, "book.bills.done")}</h3>
              <ul className="flex flex-col divide-y divide-line">
                {closed.map((c) => (
                  <li key={c.id} className="flex flex-wrap items-start justify-between gap-2 py-2">
                    <span className="flex min-w-0 flex-col gap-1">
                      <span className="break-words">{claimTitle(locale, c)}</span>
                      <span className="break-words text-small text-ink-muted">
                        {t(locale, "claims.by", {
                          name: c.submitted_by ?? "",
                          date: dayText(c.spent_on),
                        })}{" "}
                        ·{" "}
                        {c.status === "approved"
                          ? t(locale, "claims.approvedAs", { ref: c.entry_ref ?? "" })
                          : t(locale, "claims.rejectedWhy", { reason: c.reason ?? "" })}
                      </span>
                      <span>
                        <StatusPill tone={c.status === "approved" ? "available" : "issue"}>
                          {t(locale, `claims.status.${c.status}`)}
                        </StatusPill>
                      </span>
                    </span>
                    <span className="tabular-nums">{formatPaise(c.amount_paise)}</span>
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      )}
    </OwnerShell>
  );
}
