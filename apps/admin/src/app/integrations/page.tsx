import { integrations } from "@nivasgo/api-client";
import { t, type MessageKey } from "@nivasgo/i18n";
import { testSendAction } from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import { Card, btn, when } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

const TESTABLE = ["sms", "whatsapp", "email", "push"] as const;
type Testable = (typeof TESTABLE)[number];

/** Every external service: adapter, last success / failure (codes only), and a test message to yourself. */
export default async function IntegrationsPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string; sent?: string; to?: string }>;
}) {
  const { user, locale, client } = await adminPage("/integrations");
  const sp = await searchParams;
  const { data } = await integrations({ client });
  const sentTo =
    sp.sent && TESTABLE.includes(sp.sent as Testable) ? (sp.to ?? "").slice(0, 60) : null;

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/integrations"
      title={t(locale, "admin.nav.integrations")}
      error={errorCode(sp.error)}
    >
      <p className="text-small text-ink-muted">{t(locale, "admin.int.help")}</p>
      {sentTo && (
        <p role="status" className="rounded-card bg-surface-subtle p-3">
          {t(locale, "admin.int.queued", { to: sentTo })}
        </p>
      )}
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      <div className="grid grid-cols-1 gap-3 lg:grid-cols-2">
        {(data ?? []).map((s) => {
          const healthy = !s.last_failure_at || (s.last_success_at ?? "") > s.last_failure_at;
          return (
            <Card key={s.service}>
              <p className="flex flex-wrap items-center gap-2 font-semibold">
                {t(locale, `admin.int.service.${s.service}` as MessageKey)}
                <span className="font-mono font-normal text-ink-muted">{s.adapter}</span>
                <span
                  className={`rounded-chip px-2 text-small ${
                    !s.configured
                      ? "bg-warn-bg text-warn-text"
                      : healthy
                        ? "bg-surface-subtle text-ink-hover"
                        : "border border-danger text-danger"
                  }`}
                >
                  {t(
                    locale,
                    !s.configured
                      ? "admin.int.devAdapter"
                      : healthy
                        ? "admin.int.ok"
                        : "admin.int.failing",
                  )}
                </span>
              </p>
              <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1 text-small">
                <dt className="text-ink-muted">{t(locale, "admin.int.lastSuccess")}</dt>
                <dd>{when(s.last_success_at)}</dd>
                <dt className="text-ink-muted">{t(locale, "admin.int.lastFailure")}</dt>
                <dd>
                  {when(s.last_failure_at)}
                  {s.last_failure_code && (
                    <span className="font-mono"> · {s.last_failure_code}</span>
                  )}
                </dd>
                <dt className="text-ink-muted">{t(locale, "admin.int.failures24h")}</dt>
                <dd className="tabular-nums">{s.failures_24h}</dd>
                {s.sent_24h != null && (
                  <>
                    <dt className="text-ink-muted">{t(locale, "admin.int.delivered24h")}</dt>
                    <dd className="tabular-nums">
                      {s.sent_24h} · {t(locale, "admin.tpl.failed", { n: s.failed_24h ?? 0 })}
                    </dd>
                  </>
                )}
              </dl>
              {TESTABLE.includes(s.service as Testable) && (
                <form action={testSendAction.bind(null, s.service as Testable)}>
                  <button type="submit" className={btn.secondary}>
                    {t(locale, "admin.int.test")}
                  </button>
                </form>
              )}
            </Card>
          );
        })}
      </div>
    </AdminShell>
  );
}
