import { featureFlags } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { hasRole } from "@nivasgo/web-session";
import { setFlagAction } from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import { Card, ReasonForm, when } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

/** Platform-wide switches. Everyone on the team can see them; only platform admins change them. */
export default async function FlagsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/flags");
  const { data } = await featureFlags({ client });
  const canChange = hasRole(user, "platform_admin");

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/flags"
      title={t(locale, "admin.nav.flags")}
      error={errorCode((await searchParams).error)}
    >
      <p className="text-small text-ink-muted">{t(locale, "admin.flags.help")}</p>
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      <ul className="flex flex-col gap-3">
        {(data ?? []).map((f) => (
          <li key={f.key}>
            <Card>
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                <span className="font-mono">{f.key}</span>
                <span
                  className={`rounded-chip px-2 text-small ${
                    f.enabled ? "bg-surface-subtle text-ink-hover" : "bg-warn-bg text-warn-text"
                  }`}
                >
                  {t(locale, f.enabled ? "admin.flags.on" : "admin.flags.off")}
                </span>
              </p>
              <p>{f.description}</p>
              <p className="text-small text-ink-muted">
                {t(locale, "admin.flags.changed", { when: when(f.updated_at) })}
              </p>
              {canChange && (
                <ReasonForm
                  action={setFlagAction.bind(null, f.key, !f.enabled)}
                  locale={locale}
                  label="admin.flags.reason"
                  button={f.enabled ? "admin.flags.turnOff" : "admin.flags.turnOn"}
                  danger={f.enabled}
                />
              )}
            </Card>
          </li>
        ))}
      </ul>
    </AdminShell>
  );
}
