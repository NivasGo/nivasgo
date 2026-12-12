import { documentQueue } from "@nivasgo/api-client";
import { formatDate, t } from "@nivasgo/i18n";
import { rejectDocumentAction, verifyDocumentAction } from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import { Card, Empty, Pager, ReasonForm, Tabs, btn, when, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

type State = "waiting" | "expiring" | "rejected";

/** Compliance verification queue (docs/design/screens/admin/Verification.dc.html). */
export default async function VerificationPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; cursor?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/verification");
  const sp = await searchParams;
  const state: State = sp.state === "expiring" || sp.state === "rejected" ? sp.state : "waiting";
  const { data } = await documentQueue({
    client,
    query: { state, cursor: sp.cursor, limit: 20 },
  });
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
        tabs={(["waiting", "expiring", "rejected"] as const).map((s) => ({
          key: s,
          href: `/verification?state=${s}`,
          text: `admin.ver.${s}`,
        }))}
      />
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      {data && items.length === 0 && <Empty locale={locale} />}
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
          data?.next_cursor ? withQuery("/verification", { state, cursor: data.next_cursor }) : null
        }
      />
    </AdminShell>
  );
}
