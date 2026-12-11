import { listComplaints, type Complaint } from "@nivasgo/api-client";
import { formatDayMonth, t, type Locale } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { openFor, statusTone, whereText } from "@/components/ComplaintTimeline";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, EmptyState, PageHeader, StatusPill, btn } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.complaints"), robots: { index: false, follow: false } };
}

const STATES = ["open", "done"] as const;
type State = (typeof STATES)[number];

function Row({ c, locale, state }: { c: Complaint; locale: Locale; state: State }) {
  return (
    <li className="border-b border-line last:border-b-0">
      <Link
        href={`/owner/complaints/${c.id}`}
        className="flex flex-col gap-1 py-3 text-ink no-underline sm:flex-row sm:items-start sm:justify-between sm:gap-4"
      >
        <span className="flex min-w-0 flex-col gap-1">
          <span className="font-semibold">
            {t(locale, `cp.cat.${c.category}`)} · {whereText(locale, c)}
          </span>
          <span className="line-clamp-2 break-words text-ink-muted">{c.description}</span>
          <span className="text-small text-ink-muted tabular-nums">
            {c.ref} ·{" "}
            {c.assignee
              ? t(locale, "cp.assignedTo", {
                  name: c.assignee.name ?? t(locale, `role.${c.assignee.role}`),
                })
              : t(locale, "cp.notAssigned")}
          </span>
        </span>
        <span className="flex shrink-0 flex-wrap items-center gap-2 sm:flex-col sm:items-end">
          <StatusPill tone={statusTone(c.status)}>{t(locale, `cp.status.${c.status}`)}</StatusPill>
          <span className="text-small text-ink-muted tabular-nums">
            {state === "open"
              ? openFor(locale, c.open_days)
              : t(locale, "cp.raised", { date: formatDayMonth(locale, c.created_at) })}
          </span>
        </span>
      </Link>
    </li>
  );
}

/**
 * Complaints (docs/adr/0032 §4): open ones oldest first with how long each has been open, then resolved and
 * closed. Owners and wardens see all; staff see the ones assigned to them, with the room and bed only.
 */
export default async function ComplaintsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; limit?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/complaints");
  const sp = await searchParams;
  const state: State = STATES.find((s) => s === sp.state) ?? "open";
  const limit = sp.limit === "100" ? 100 : 30;
  const client = await sessionClient(WEB_SESSION);
  const property = ctx.property;
  const headers = property ? { "x-operator-id": property.operator_id } : undefined;
  const { data } = property
    ? await listComplaints({
        client,
        headers,
        query: { state, property_id: property.id, limit },
      })
    : { data: undefined };

  return (
    <OwnerShell ctx={ctx} locale={locale} active="complaints">
      <PageHeader
        title={t(locale, "oc.nav.complaints")}
        sub={ctx.canManage ? undefined : t(locale, "cp.staffNote")}
      />
      {!property || !data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <nav aria-label={t(locale, "oc.nav.complaints")} className="flex gap-2 overflow-x-auto">
            {STATES.map((s) => {
              const label = t(locale, `cp.tab.${s}`);
              return (
                <Link
                  key={s}
                  href={`/owner/complaints?state=${s}`}
                  aria-current={state === s ? "page" : undefined}
                  className={`inline-flex min-h-11 shrink-0 items-center rounded-chip px-4 no-underline ${
                    state === s
                      ? "bg-ink font-semibold text-surface hover:text-surface"
                      : "bg-surface-subtle text-ink hover:bg-accent-tint"
                  }`}
                >
                  {s === "open"
                    ? t(locale, "tasks.tabCount", { label, count: data.open_count })
                    : label}
                </Link>
              );
            })}
          </nav>
          <Card>
            {data.items.length === 0 ? (
              <EmptyState text={t(locale, state === "open" ? "cp.noneOpen" : "cp.noneDone")} />
            ) : (
              <ul className="flex flex-col">
                {data.items.map((c) => (
                  <Row key={c.id} c={c} locale={locale} state={state} />
                ))}
              </ul>
            )}
            {data.next_cursor && limit < 100 && (
              <Link href={`/owner/complaints?state=${state}&limit=100`} className={btn.secondary}>
                {t(locale, "tasks.more")}
              </Link>
            )}
          </Card>
        </>
      )}
    </OwnerShell>
  );
}
