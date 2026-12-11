import { getBookEntry } from "@nivasgo/api-client";
import { errorMessage, formatPaise, t, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { reverseAction } from "@/app/owner/book/actions";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { categoryText, dayText } from "@/lib/book";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "book.title"), robots: { index: false, follow: false } };
}

/** One entry of the book: what, how, who added it, its receipt photo, and (owner) reversal with a reason. */
export default async function BookEntryPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ done?: string; error?: string }>;
}) {
  const locale = await getLocale();
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const ctx = await ownerContext(`/owner/book/entries/${id}`);
  if (!ctx.canManage) redirect("/owner/beds");
  const sp = await searchParams;
  const operatorId = ctx.property?.operator_id ?? "";
  const { data: e, response } = await getBookEntry({
    client: await sessionClient(WEB_SESSION),
    headers: operatorId ? { "x-operator-id": operatorId } : undefined,
    path: { book_entry_id: id },
  });
  if (!e && response?.status === 404) notFound();
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const facts: [string, string][] = e
    ? [
        [
          t(locale, "book.entry.amount"),
          `${e.direction === "in" ? "+" : "−"}${formatPaise(e.amount_paise)}`,
        ],
        [t(locale, "book.form.category"), categoryText(locale, e.category_key, e.category_name)],
        [
          t(locale, e.direction === "in" ? "book.form.receivedBy" : "book.form.paidBy"),
          t(locale, `method.${e.method}` as MessageKey),
        ],
        [t(locale, "book.form.date"), dayText(locale, e.entry_date)],
        [t(locale, "book.form.property"), e.property],
        ...(e.vendor
          ? [
              [
                t(locale, e.direction === "in" ? "book.entry.receivedFrom" : "book.entry.paidTo"),
                e.vendor,
              ] as [string, string],
            ]
          : []),
        ...(e.note ? [[t(locale, "book.entry.note"), e.note] as [string, string]] : []),
      ]
    : [];

  return (
    <OwnerShell ctx={ctx} locale={locale} active="book">
      <PageHeader
        title={e ? t(locale, "book.entry.title", { ref: e.ref }) : t(locale, "book.title")}
        sub={
          e
            ? t(locale, "book.entry.addedBy", {
                name: e.created_by ?? "NivasGo",
                date: dayText(locale, e.created_at.slice(0, 10)),
              })
            : undefined
        }
        actions={
          <Link href="/owner/book" className={btn.secondary}>
            {t(locale, "book.title")}
          </Link>
        }
      />
      {sp.done === "reversed" && <Alert tone="ok">{t(locale, "book.reverse.done")}</Alert>}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}
      {!e ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <Card>
            {e.reversed && (
              <p className="flex flex-wrap items-center gap-2">
                <StatusPill tone="issue">{t(locale, "book.reversed")}</StatusPill>
                <span className="text-small">
                  {t(locale, "book.reversedLine", {
                    name: e.reversed.by ?? "NivasGo",
                    date: dayText(locale, e.reversed.at.slice(0, 10)),
                    ref: e.reversed.ref,
                    reason: e.reversed.reason,
                  })}
                </span>
              </p>
            )}
            {e.reverses_ref && <p>{t(locale, "book.reversalOf", { ref: e.reverses_ref })}</p>}
            <dl className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-[12rem_1fr]">
              {facts.map(([k, v]) => (
                <div key={k} className="contents">
                  <dt className="text-small text-ink-muted">{k}</dt>
                  <dd className={`break-words ${e.reversed ? "line-through" : ""}`}>{v}</dd>
                </div>
              ))}
            </dl>
            {e.bill_id && (
              <p className="text-small text-ink-muted">{t(locale, "book.entry.forBill")}</p>
            )}
            {e.receipt_upload_id && (
              <a
                href={`/owner/files/${e.receipt_upload_id}`}
                target="_blank"
                rel="noreferrer"
                className={`${btn.secondary} self-start`}
              >
                {t(locale, "book.viewReceipt")}
              </a>
            )}
          </Card>
          {e.kind === "entry" && !e.reversed && (
            <Card title={t(locale, "book.reverse.title")}>
              {ctx.isOwner ? (
                <form
                  action={reverseAction.bind(null, operatorId, e.id)}
                  className="flex flex-col gap-3"
                >
                  <p className="text-small text-ink-muted">{t(locale, "book.reverse.help")}</p>
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{t(locale, "book.reverse.reason")}</span>
                    <input name="reason" required minLength={5} maxLength={300} className={input} />
                  </label>
                  <button type="submit" className={`${btn.danger} self-start`}>
                    {t(locale, "book.reverse.button")}
                  </button>
                </form>
              ) : (
                <p className="text-ink-muted">{t(locale, "book.ownerOnlyReverse")}</p>
              )}
            </Card>
          )}
        </>
      )}
    </OwnerShell>
  );
}
