import { auditLog } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { AdminShell } from "@/components/AdminShell";
import { Empty, Pager, btn, input, when, withQuery } from "@/components/ui";
import { adminPage } from "@/lib/admin";

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Audit log viewer (newest first). Opening it is itself logged. */
export default async function AuditPage({
  searchParams,
}: {
  searchParams: Promise<{
    action?: string;
    entity?: string;
    entity_id?: string;
    actor?: string;
    cursor?: string;
  }>;
}) {
  const { user, locale, client } = await adminPage("/audit");
  const sp = await searchParams;
  const filters = {
    action: (sp.action ?? "").slice(0, 60) || undefined,
    entity: (sp.entity ?? "").slice(0, 40) || undefined,
    entity_id: (sp.entity_id ?? "").slice(0, 80) || undefined,
    actor: sp.actor && UUID.test(sp.actor) ? sp.actor : undefined,
  };
  const { data } = await auditLog({
    client,
    query: {
      action: filters.action,
      entity: filters.entity,
      entity_id: filters.entity_id,
      actor_id: filters.actor,
      cursor: sp.cursor,
      limit: 50,
    },
  });
  const items = data?.items ?? [];

  return (
    <AdminShell locale={locale} user={user} current="/audit" title={t(locale, "admin.nav.audit")}>
      <form className="grid grid-cols-1 gap-2 sm:grid-cols-2 lg:grid-cols-5" action="/audit">
        {(
          [
            ["action", "admin.audit.action"],
            ["entity", "admin.audit.entity"],
            ["entity_id", "admin.audit.entityId"],
            ["actor", "admin.audit.actor"],
          ] as const
        ).map(([name, label]) => (
          <input
            key={name}
            name={name}
            defaultValue={filters[name] ?? ""}
            placeholder={t(locale, label)}
            aria-label={t(locale, label)}
            className={input}
          />
        ))}
        <button type="submit" className={btn.secondary}>
          {t(locale, "admin.find")}
        </button>
      </form>
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      {data && items.length === 0 && <Empty locale={locale} />}
      <ol className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface">
        {items.map((e) => (
          <li key={e.id} className="flex flex-col gap-1 p-3 text-small">
            <p>
              <b className="font-mono">{e.action}</b> · {e.entity}
              {e.entity_id && (
                <>
                  {" "}
                  <a
                    href={withQuery("/audit", { entity: e.entity, entity_id: e.entity_id })}
                    className="break-all font-mono"
                  >
                    {e.entity_ref ?? e.entity}
                  </a>
                </>
              )}
            </p>
            <p className="text-ink-muted">
              {when(locale, e.at)} ·{" "}
              {e.actor_id ? (
                <a href={withQuery("/audit", { actor: e.actor_id })}>{e.actor}</a>
              ) : (
                t(locale, "admin.audit.system")
              )}
            </p>
            {Object.keys(e.detail).length > 0 && (
              <p className="break-words font-mono text-ink-muted">
                {Object.entries(e.detail)
                  .map(([k, v]) => `${k}=${String(v)}`)
                  .join(" · ")}
              </p>
            )}
          </li>
        ))}
      </ol>
      <Pager
        locale={locale}
        href={
          data?.next_cursor ? withQuery("/audit", { ...filters, cursor: data.next_cursor }) : null
        }
      />
    </AdminShell>
  );
}
