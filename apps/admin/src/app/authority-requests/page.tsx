import { authorityRequestQueue } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import {
  approveAuthorityRequestAction,
  rejectAuthorityRequestAction,
  revokeAuthorityRequestAction,
} from "@/app/authority-actions";
import { AdminShell } from "@/components/AdminShell";
import { RequestStatus } from "@/components/AuthorityBits";
import { Card, Empty, Pager, ReasonForm, Tabs, btn, input, when, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

type State = "waiting" | "open" | "closed";

/**
 * Authority requests (docs/adr/0023): two different platform admins approve, never the requester. Check
 * the legal reference against the organisation and the scope against the purpose before approving.
 */
export default async function AuthorityQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; cursor?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/authority-requests");
  const sp = await searchParams;
  const state: State = sp.state === "open" || sp.state === "closed" ? sp.state : "waiting";
  const { data } = await authorityRequestQueue({
    client,
    query: { state, cursor: sp.cursor, limit: 20 },
  });
  const items = data?.items ?? [];

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/authority-requests"
      title={t(locale, "admin.nav.authorityQueue")}
      error={errorCode(sp.error)}
    >
      <p className="text-ink-muted">{t(locale, "authp.queueHelp")}</p>
      <Tabs
        locale={locale}
        label={t(locale, "admin.nav.authorityQueue")}
        current={state}
        tabs={(["waiting", "open", "closed"] as const).map((s) => ({
          key: s,
          href: `/authority-requests?state=${s}`,
          text: `authp.queue.${s}`,
        }))}
      />
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      {data && items.length === 0 && <Empty locale={locale} />}
      <ul className="flex flex-col gap-3">
        {items.map((r) => (
          <li key={r.id}>
            <Card>
              <div className="flex flex-wrap items-center justify-between gap-2">
                <b>
                  {r.reference} · {r.org} · {t(locale, `authp.scope.${r.scope}`)}
                </b>
                <RequestStatus locale={locale} r={r} />
              </div>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
                <dt className="text-ink-muted">{t(locale, "authp.officer")}</dt>
                <dd>
                  {r.requested_by} · {when(locale, r.requested_at)}
                </dd>
                <dt className="text-ink-muted">{t(locale, "authp.purpose")}</dt>
                <dd>{t(locale, `authp.purpose.${r.purpose}`)}</dd>
                <dt className="text-ink-muted">{t(locale, "authp.legalReference")}</dt>
                <dd>{r.legal_reference}</dd>
                {r.follows_reference && (
                  <>
                    <dt className="text-ink-muted">{t(locale, "authp.follows")}</dt>
                    <dd>{r.follows_reference}</dd>
                  </>
                )}
                {r.person_name && (
                  <>
                    <dt className="text-ink-muted">{t(locale, "authp.personName")}</dt>
                    <dd>
                      {r.person_name}
                      {r.person_phone ? ` · ${r.person_phone}` : ""}
                    </dd>
                  </>
                )}
                {r.property && (
                  <>
                    <dt className="text-ink-muted">{t(locale, "authp.hostel")}</dt>
                    <dd>
                      {r.property} · {r.locality}
                    </dd>
                  </>
                )}
                {r.current_matches !== null && r.current_matches !== undefined && (
                  <>
                    <dt className="text-ink-muted">{t(locale, "authp.matchingNow")}</dt>
                    <dd>
                      {t(locale, "authp.matchCount", {
                        matches: r.current_matches,
                        hostels: r.current_match_hostels ?? 0,
                      })}
                    </dd>
                  </>
                )}
                <dt className="text-ink-muted">{t(locale, "authp.accessFor")}</dt>
                <dd>{t(locale, "authp.hours", { hours: r.access_hours })}</dd>
                {r.confidential && (
                  <>
                    <dt className="text-ink-muted">{t(locale, "authp.confidentialShort")}</dt>
                    <dd>{r.confidential_reason}</dd>
                  </>
                )}
                <dt className="text-ink-muted">{t(locale, "authp.approvals")}</dt>
                <dd>
                  {r.approvers.length === 0
                    ? "—"
                    : r.approvers
                        .map(
                          (a) =>
                            `${a.approver} (${when(locale, a.approved_at)})${a.note ? `: ${a.note}` : ""}`,
                        )
                        .join(" · ")}
                </dd>
              </dl>
              {r.close_reason && (
                <p className="rounded-card bg-warn-bg p-3 text-warn-text">
                  {t(locale, "authp.closedBecause", { reason: r.close_reason })}
                </p>
              )}
              {state === "waiting" && (
                <div className="flex flex-col gap-2">
                  <form
                    action={approveAuthorityRequestAction.bind(null, r.id)}
                    className="flex flex-wrap gap-2"
                  >
                    <input
                      name="note"
                      maxLength={500}
                      placeholder={t(locale, "authp.approveNote")}
                      aria-label={t(locale, "authp.approveNote")}
                      className={`${input} flex-1`}
                    />
                    <button type="submit" className={btn.primary}>
                      {t(locale, "authp.approve")}
                    </button>
                  </form>
                  <ReasonForm
                    action={rejectAuthorityRequestAction.bind(null, r.id)}
                    locale={locale}
                    label="authp.reasonOfficer"
                    button="authp.reject"
                  />
                </div>
              )}
              {state === "open" && (
                <ReasonForm
                  action={revokeAuthorityRequestAction.bind(null, r.id)}
                  locale={locale}
                  label="authp.reasonOfficer"
                  button="authp.revoke"
                />
              )}
            </Card>
          </li>
        ))}
      </ul>
      <Pager
        locale={locale}
        href={
          data?.next_cursor
            ? withQuery("/authority-requests", { state, cursor: data.next_cursor })
            : null
        }
      />
    </AdminShell>
  );
}
