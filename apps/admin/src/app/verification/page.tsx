import { documentQueue, upiIdCheckQueue } from "@nivasgo/api-client";
import { formatDate, t } from "@nivasgo/i18n";
import {
  rejectDocumentAction,
  upiDoesNotMatchAction,
  upiMatchesAction,
  verifyDocumentAction,
} from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import { Card, Empty, Pager, ReasonForm, Tabs, btn, when, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

type State = "waiting" | "expiring" | "rejected" | "upi";

/** Compliance verification queue (docs/design/screens/admin/Verification.dc.html). */
export default async function VerificationPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; cursor?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/verification");
  const sp = await searchParams;
  const state: State =
    sp.state === "expiring" || sp.state === "rejected" || sp.state === "upi" ? sp.state : "waiting";
  // The UPI ID check shares this screen: the owner's UPI ID and UPI name next to their verified documents.
  const upi = state === "upi";
  const { data } = upi
    ? { data: undefined }
    : await documentQueue({ client, query: { state, cursor: sp.cursor, limit: 20 } });
  const { data: upiData } = upi
    ? await upiIdCheckQueue({ client, query: { cursor: sp.cursor, limit: 20 } })
    : { data: undefined };
  const items = data?.items ?? [];
  const date = (d: string | null) => (d ? formatDate(locale, new Date(d)) : "—");

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/verification"
      title={t(locale, "admin.ver.title")}
      error={errorCode(sp.error)}
    >
      <Tabs
        locale={locale}
        label={t(locale, "admin.ver.title")}
        current={state}
        tabs={(["waiting", "expiring", "rejected", "upi"] as const).map((s) => ({
          key: s,
          href: `/verification?state=${s}`,
          text: s === "upi" ? ("admin.upi.tab" as const) : (`admin.ver.${s}` as const),
        }))}
      />
      {!upi && !data && <p role="alert">{t(locale, "search.error")}</p>}
      {data && items.length === 0 && <Empty locale={locale} />}
      {upi && !upiData && <p role="alert">{t(locale, "search.error")}</p>}
      {upi && <p className="text-small text-ink-muted">{t(locale, "admin.upi.help")}</p>}
      {upiData && upiData.items.length === 0 && <Empty locale={locale} />}
      {upi && (
        <ul className="flex flex-col gap-3">
          {(upiData?.items ?? []).map((u) => (
            <li key={u.id}>
              <Card>
                <p className="font-semibold">
                  {u.operator_name} ·{" "}
                  {u.property_name
                    ? t(locale, "admin.upi.for", { property: u.property_name })
                    : t(locale, "admin.upi.forAll")}
                </p>
                <p className="text-small text-ink-muted">
                  {t(locale, "admin.ver.uploaded", { when: when(locale, u.created_at) })}
                </p>
                <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                  <dt className="text-ink-muted">{t(locale, "admin.upi.id")}</dt>
                  <dd className="break-all">{u.upi_id}</dd>
                  <dt className="text-ink-muted">{t(locale, "admin.upi.name")}</dt>
                  <dd className="font-semibold">{u.upi_name}</dd>
                  <dt className="text-ink-muted">{t(locale, "admin.upi.legal")}</dt>
                  <dd>{u.legal_name ?? "—"}</dd>
                  <dt className="text-ink-muted">{t(locale, "admin.upi.owners")}</dt>
                  <dd>{u.owner_names.join(", ") || "—"}</dd>
                </dl>
                {u.current_upi_name && (
                  <p className="text-small text-ink-muted">
                    {t(locale, "admin.upi.replaces", { name: u.current_upi_name })}
                  </p>
                )}
                <details className="flex flex-col gap-1">
                  <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
                    {t(locale, "admin.upi.docs")} ({u.documents.length})
                  </summary>
                  {u.documents.length === 0 ? (
                    <p className="text-small text-ink-muted">{t(locale, "admin.upi.noDocs")}</p>
                  ) : (
                    <ul className="flex flex-col">
                      {u.documents.map((d, i) => (
                        <li key={`${d.doc_type}-${i}`} className="flex flex-wrap gap-x-3">
                          <span>
                            {t(locale, `check.${d.doc_type}` as Parameters<typeof t>[1])} ·{" "}
                            {d.property_name}
                          </span>
                          {d.upload_id && (
                            <a
                              href={`/files/${d.upload_id}`}
                              target="_blank"
                              rel="noreferrer"
                              className="flex min-h-11 items-center font-semibold"
                            >
                              {t(locale, "admin.ver.open")} ↗
                            </a>
                          )}
                        </li>
                      ))}
                    </ul>
                  )}
                </details>
                <div className="flex flex-wrap items-start gap-2">
                  <form action={upiMatchesAction.bind(null, u.id)}>
                    <button type="submit" className={btn.primary}>
                      {t(locale, "admin.upi.matches")}
                    </button>
                  </form>
                  <ReasonForm
                    action={upiDoesNotMatchAction.bind(null, u.id)}
                    locale={locale}
                    label="admin.reasonOwner"
                    button="admin.upi.noMatch"
                  />
                </div>
              </Card>
            </li>
          ))}
        </ul>
      )}
      <ul className="flex flex-col gap-3">
        {items.map((d) => (
          <li key={d.id}>
            <Card>
              <p className="font-semibold">
                {t(locale, `check.${d.doc_type}` as Parameters<typeof t>[1])} · {d.property}
                {d.locality ? ` ${d.locality}` : ""}
              </p>
              <p className="text-small text-ink-muted">
                {t(locale, "admin.ver.operator", { operator: d.operator })} ·{" "}
                {t(locale, "admin.ver.uploaded", { when: when(locale, d.created_at) })}
              </p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt className="text-ink-muted">{t(locale, "admin.ver.number")}</dt>
                <dd>{d.doc_number}</dd>
                <dt className="text-ink-muted">{t(locale, "admin.ver.issued")}</dt>
                <dd>{date(d.issued_on)}</dd>
                <dt className="text-ink-muted">{t(locale, "admin.ver.validUntil")}</dt>
                <dd>{date(d.expires_on)}</dd>
              </dl>
              {d.upload_id && (
                <a
                  href={`/files/${d.upload_id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="flex min-h-11 items-center self-start font-semibold"
                >
                  {t(locale, "admin.ver.open")} ↗
                </a>
              )}
              <p className="text-small text-ink-muted">{t(locale, "admin.ver.checkHint")}</p>
              {d.rejection_reason && (
                <p className="rounded-card bg-warn-bg p-3 text-warn-text">
                  {t(locale, "admin.ver.rejectedBecause", { reason: d.rejection_reason })}
                </p>
              )}
              {state === "waiting" && (
                <div className="flex flex-wrap items-start gap-2">
                  <form action={verifyDocumentAction.bind(null, d.id)}>
                    <button type="submit" className={btn.primary}>
                      {t(locale, "admin.ver.verify")}
                    </button>
                  </form>
                  <ReasonForm
                    action={rejectDocumentAction.bind(null, d.id)}
                    locale={locale}
                    label="admin.reasonOwner"
                    button="admin.ver.reject"
                  />
                </div>
              )}
            </Card>
          </li>
        ))}
      </ul>
      <Pager
        locale={locale}
        href={
          (upi ? upiData?.next_cursor : data?.next_cursor)
            ? withQuery("/verification", {
                state,
                cursor: (upi ? upiData?.next_cursor : data?.next_cursor) ?? "",
              })
            : null
        }
      />
    </AdminShell>
  );
}
