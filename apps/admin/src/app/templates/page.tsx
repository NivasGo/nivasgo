import { messageTemplates } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { AdminShell } from "@/components/AdminShell";
import { Empty, btn, input } from "@/components/ui";
import { adminPage } from "@/lib/admin";

/**
 * Message template registry: every (event, channel, language) with its provider id, whether it
 * still needs registering (DLT / WhatsApp), and 30 days of delivery. Wording changes go through
 * app/notifications/catalog.py and the provider's approval, not this page.
 */
export default async function TemplatesPage({
  searchParams,
}: {
  searchParams: Promise<{ event?: string; pending?: string }>;
}) {
  const { user, locale, client } = await adminPage("/templates");
  const sp = await searchParams;
  const event = (sp.event ?? "").slice(0, 60);
  const { data } = await messageTemplates({ client, query: { event: event || undefined } });
  const rows = (data ?? []).filter((r) => sp.pending !== "1" || r.needs_registration);
  const toRegister = (data ?? []).filter((r) => r.needs_registration).length;

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/templates"
      title={t(locale, "admin.nav.templates")}
    >
      <p className="text-caption text-ink-600">{t(locale, "admin.tpl.help")}</p>
      <form className="flex flex-wrap items-center gap-2" action="/templates">
        <input
          name="event"
          defaultValue={event}
          placeholder={t(locale, "admin.tpl.event")}
          aria-label={t(locale, "admin.tpl.event")}
          className={`${input} flex-1`}
        />
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            name="pending"
            value="1"
            defaultChecked={sp.pending === "1"}
            className="size-5 accent-teal-700"
          />
          {t(locale, "admin.tpl.onlyPending", { n: toRegister })}
        </label>
        <button type="submit" className={btn.secondary}>
          {t(locale, "admin.find")}
        </button>
      </form>
      {data && rows.length === 0 && <Empty locale={locale} />}
      <div className="overflow-x-auto rounded-card border border-line bg-ground">
        <table className="w-full text-left text-caption">
          <thead className="bg-ground-muted">
            <tr>
              {(["event", "channel", "providerId", "body", "sent"] as const).map((h) => (
                <th key={h} scope="col" className="p-2 font-semibold">
                  {t(locale, `admin.tpl.col.${h}`)}
                </th>
              ))}
            </tr>
          </thead>
          <tbody>
            {rows.map((r) => (
              <tr
                key={`${r.event_key}/${r.channel}/${r.language}`}
                className="border-t border-line align-top"
              >
                <td className="p-2 font-mono">
                  {r.event_key}
                  {!r.active && ` (${t(locale, "admin.tpl.inactive")})`}
                </td>
                <td className="p-2 whitespace-nowrap">
                  {r.channel} · {r.language}
                </td>
                <td className={`p-2 font-mono ${r.needs_registration ? "text-danger" : ""}`}>
                  {r.provider_template_id ?? "—"}
                  {r.needs_registration && ` · ${t(locale, "admin.tpl.register")}`}
                </td>
                <td className="max-w-[28rem] p-2">{r.body}</td>
                <td className="p-2 whitespace-nowrap tabular-nums">
                  {r.sent_30d}
                  {r.failed_30d > 0 && (
                    <span className="text-danger">
                      {" "}
                      · {t(locale, "admin.tpl.failed", { n: r.failed_30d })}
                    </span>
                  )}
                </td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
    </AdminShell>
  );
}
