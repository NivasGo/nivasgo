import { dataRequests, findUser } from "@nivasgo/api-client";
import { formatDayMonth, t, type MessageKey } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import {
  closeDataRequestAction,
  recordDataRequestAction,
  setUserActiveAction,
} from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import {
  Card,
  Empty,
  Pager,
  ReasonForm,
  Tabs,
  btn,
  input,
  when,
  withQuery,
  StatusPill,
} from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

function normalize(phone: string): string | null {
  const digits = phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

/** One field takes a mobile or an email: an exact email (any case) or an exact 10-digit number, nothing partial. */
function parsePerson(raw: string): { phone: string } | { email: string } | null {
  const v = raw.trim();
  if (v.includes("@")) {
    const email = v.toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && email.length <= 254 ? { email } : null;
  }
  const phone = normalize(v);
  return phone ? { phone } : null;
}

/**
 * Users & data requests. A person is found only by their exact phone number or email (no browsing); every
 * lookup and export is logged. Requests made outside the app are recorded by support with how the
 * requester's identity was confirmed; only a platform admin downloads a copy, and only against an
 * open request. Erasure requests show what still blocks them.
 */
export default async function UsersPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    person?: string;
    phone?: string;
    state?: string;
    cursor?: string;
    error?: string;
  }>;
}) {
  const { user, locale, client } = await adminPage("/users");
  const sp = await searchParams;
  const view = sp.view === "requests" ? "requests" : "lookup";
  const isAdmin = hasRole(user, "platform_admin");
  const tabs = (
    <Tabs
      locale={locale}
      label={t(locale, "admin.nav.users")}
      current={view}
      tabs={[
        { key: "lookup", href: "/users", text: "admin.usr.lookup" },
        { key: "requests", href: "/users?view=requests", text: "admin.usr.requests" },
      ]}
    />
  );

  if (view === "requests") {
    const state = sp.state === "closed" ? "closed" : "requested";
    const { data } = await dataRequests({ client, query: { state, cursor: sp.cursor, limit: 20 } });
    const items = data?.items ?? [];
    return (
      <AdminShell
        locale={locale}
        user={user}
        current="/users"
        title={t(locale, "admin.nav.users")}
        error={errorCode(sp.error)}
      >
        {tabs}
        <Tabs
          locale={locale}
          label={t(locale, "admin.usr.requests")}
          current={state}
          tabs={(["requested", "closed"] as const).map((s) => ({
            key: s,
            href: `/users?view=requests&state=${s}`,
            text: `admin.usr.req.${s}`,
          }))}
        />
        <p className="text-small text-ink-muted">{t(locale, "admin.usr.erasureHelp")}</p>
        {!data && <p role="alert">{t(locale, "search.error")}</p>}
        {data && items.length === 0 && <Empty locale={locale} />}
        <ul className="flex flex-col gap-3">
          {items.map((r) => (
            <li key={r.id}>
              <Card>
                <p className="font-semibold">
                  {t(locale, `admin.usr.kind.${r.kind}` as MessageKey)} ·{" "}
                  {t(locale, "admin.usr.due", { date: formatDayMonth(locale, r.due_by) })}
                  {r.status === "requested" && new Date(r.due_by) < new Date() && (
                    <span className="ml-2 text-danger">{t(locale, "admin.usr.overdue")}</span>
                  )}
                </p>
                <p className="text-small text-ink-muted">
                  {when(locale, r.requested_at)} ·{" "}
                  <a href={withQuery("/audit", { entity: "user", entity_id: r.user_id })}>
                    {t(locale, "admin.usr.history")}
                  </a>
                </p>
                {r.channel === "outside" && (
                  <p className="text-small">
                    {t(locale, "admin.usr.outside")} · {t(locale, "admin.usr.identityShown")}{" "}
                    {r.identity_check}
                  </p>
                )}
                {r.reason && <p>“{r.reason}”</p>}
                {r.outcome && <p className="rounded-card bg-surface-subtle p-3">{r.outcome}</p>}
                {r.blockers.length > 0 && (
                  <p className="rounded-card bg-warn-bg p-3 text-warn-text">
                    {t(locale, "admin.usr.blockedBy")}{" "}
                    {r.blockers
                      .map((b) => t(locale, `admin.usr.blocker.${b}` as MessageKey))
                      .join(", ")}
                  </p>
                )}
                {r.status === "requested" && isAdmin && r.kind === "export" && (
                  <div className="flex flex-wrap items-start gap-2">
                    <a
                      href={withQuery(`/users/${r.user_id}/export`, { request: r.id })}
                      className={btn.secondary}
                    >
                      {t(locale, "admin.usr.export")}
                    </a>
                    <ReasonForm
                      action={closeDataRequestAction.bind(null, r.id, "reject")}
                      locale={locale}
                      label="admin.usr.rejectReason"
                      button="admin.usr.rejectRequest"
                      danger={false}
                      name="outcome"
                    />
                  </div>
                )}
                {r.status === "requested" && isAdmin && r.kind === "erasure" && (
                  <div className="flex flex-wrap items-start gap-2">
                    <form action={closeDataRequestAction.bind(null, r.id, "erase")}>
                      <button
                        type="submit"
                        disabled={r.blockers.length > 0}
                        className={`${btn.danger} disabled:opacity-60`}
                      >
                        {t(locale, "admin.usr.erase")}
                      </button>
                    </form>
                    <ReasonForm
                      action={closeDataRequestAction.bind(null, r.id, "reject")}
                      locale={locale}
                      label="admin.usr.rejectReason"
                      button="admin.usr.rejectRequest"
                      danger={false}
                      name="outcome"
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
            data?.next_cursor
              ? withQuery("/users", { view, state, cursor: data.next_cursor })
              : null
          }
        />
      </AdminShell>
    );
  }

  // ?person= (the one field) or ?phone= (older links). The access log masks both (deploy/Caddyfile).
  const raw = sp.person ?? sp.phone ?? "";
  const person = raw ? parsePerson(raw) : null;
  const found = person ? ((await findUser({ client, query: person })).data ?? []) : null;
  const here = withQuery("/users", {
    person: person ? ("email" in person ? person.email : person.phone) : undefined,
  });

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/users"
      title={t(locale, "admin.nav.users")}
      error={errorCode(sp.error) ?? (raw && !person ? "validation_failed" : null)}
    >
      {tabs}
      <form className="flex flex-wrap gap-2" action="/users">
        <input
          name="person"
          inputMode="email"
          autoComplete="off"
          defaultValue={raw}
          placeholder={t(locale, "admin.usr.phone")}
          aria-label={t(locale, "admin.usr.phone")}
          className={`${input} flex-1`}
        />
        <button type="submit" className={btn.secondary}>
          {t(locale, "admin.find")}
        </button>
      </form>
      <p className="text-small text-ink-muted">{t(locale, "admin.usr.lookupHelp")}</p>
      {found && found.length === 0 && <p>{t(locale, "admin.usr.none")}</p>}
      {found?.map((u) => (
        <Card key={u.id}>
          <p className="font-semibold">
            {u.name ?? t(locale, "admin.usr.noName")} · {u.phone ?? "—"}
            {person && "email" in person && u.email && ` · ${u.email}`}
            {!u.active && (
              <span className="ml-2 align-middle">
                <StatusPill tone={u.erased_at ? "neutral" : "issue"}>
                  {t(locale, u.erased_at ? "admin.usr.erased" : "admin.usr.blocked")}
                </StatusPill>
              </span>
            )}
          </p>
          <p className="text-small text-ink-muted">
            {u.roles.join(", ") || "—"} ·{" "}
            {t(locale, "admin.usr.counts", {
              bookings: u.bookings,
              reviews: u.reviews,
              sessions: u.open_sessions,
            })}{" "}
            · {t(locale, "admin.usr.lastLogin", { when: when(locale, u.last_login_at) })}
          </p>
          {!u.erased_at && (
            <form
              action={recordDataRequestAction.bind(null, u.id, here)}
              className="flex flex-col gap-2"
            >
              <p className="font-semibold">{t(locale, "admin.usr.recordTitle")}</p>
              <p className="text-small text-ink-muted">{t(locale, "admin.usr.recordHelp")}</p>
              <label className="flex flex-col gap-1">
                {t(locale, "admin.usr.recordKind")}
                <select name="kind" className={input} defaultValue="export">
                  <option value="export">{t(locale, "admin.usr.kind.export")}</option>
                  <option value="erasure">{t(locale, "admin.usr.kind.erasure")}</option>
                </select>
              </label>
              <label className="flex flex-col gap-1">
                {t(locale, "admin.usr.identity")}
                <textarea
                  name="identity_check"
                  required
                  minLength={5}
                  maxLength={300}
                  rows={2}
                  className={input}
                />
              </label>
              <label className="flex flex-col gap-1">
                {t(locale, "admin.usr.recordReason")}
                <input name="reason" maxLength={500} className={input} />
              </label>
              <button type="submit" className={`${btn.secondary} self-start`}>
                {t(locale, "admin.usr.record")}
              </button>
            </form>
          )}
          {isAdmin && !u.erased_at && (
            <ReasonForm
              action={setUserActiveAction.bind(null, u.id, !u.active, here)}
              locale={locale}
              label="admin.usr.blockReason"
              button={u.active ? "admin.usr.block" : "admin.usr.unblock"}
              danger={u.active}
            />
          )}
        </Card>
      ))}
    </AdminShell>
  );
}
