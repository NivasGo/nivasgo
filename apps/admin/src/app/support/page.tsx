import { adminSupportTickets } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, t, type MessageKey } from "@nivasgo/i18n";
import { closeTicketAction } from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import { Card, Empty, Pager, ReasonForm, Tabs, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

/**
 * Support tickets from Contact us and the grievance form (sections 3b and 3g): oldest open first, close with
 * a note. Support roles only; viewing is recorded in the activity log (the API writes the audit rows).
 */
export default async function SupportPage({
  searchParams,
}: {
  searchParams: Promise<{ status?: string; cursor?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/support");
  const sp = await searchParams;
  const status = sp.status === "closed" ? "closed" : "open";
  const { data } = await adminSupportTickets({
    client,
    query: { status, cursor: sp.cursor, limit: 25 },
  });
  const error = errorCode(sp.error);
  return (
    <AdminShell locale={locale} user={user} current="/support">
      <div className="flex flex-col gap-4">
        <h1 className="type-h2">{t(locale, "admin.support.title")}</h1>
        <p className="text-small text-ink-muted">{t(locale, "admin.support.logged")}</p>
        <Tabs
          locale={locale}
          label={t(locale, "admin.support.title")}
          current={status}
          tabs={[
            { key: "open", href: "/support", text: "admin.support.open" },
            { key: "closed", href: "/support?status=closed", text: "admin.support.closed" },
          ]}
        />
        {error && (
          <p role="alert" className="text-danger">
            {errorMessage(locale, error)}
          </p>
        )}
        {!data?.items.length ? (
          <Empty locale={locale} />
        ) : (
          <ul className="flex flex-col gap-3">
            {data.items.map((tk) => (
              <li key={tk.id}>
                <Card className="flex flex-col gap-2">
                  <div className="flex flex-wrap items-baseline justify-between gap-2">
                    <b className="tabular-nums">{tk.ref}</b>
                    <span className="text-small text-ink-muted">
                      {t(locale, `contact.topic.${tk.topic}` as MessageKey)} ·{" "}
                      {formatDayMonth(locale, tk.created_at)}
                    </span>
                  </div>
                  <p className="text-small">
                    {tk.name} · {tk.phone ?? tk.email}
                    {tk.booking_ref ? ` · ${tk.booking_ref}` : ""}
                  </p>
                  <p className="whitespace-pre-wrap">{tk.message}</p>
                  {tk.status === "open" ? (
                    <ReasonForm
                      action={closeTicketAction.bind(null, tk.id)}
                      locale={locale}
                      name="note"
                      label="admin.support.note"
                      button="admin.support.close"
                      danger={false}
                    />
                  ) : (
                    <p className="text-small text-ink-muted">{tk.close_note}</p>
                  )}
                </Card>
              </li>
            ))}
          </ul>
        )}
        <Pager
          locale={locale}
          href={
            data?.next_cursor ? withQuery("/support", { status, cursor: data.next_cursor }) : null
          }
        />
      </div>
    </AdminShell>
  );
}
