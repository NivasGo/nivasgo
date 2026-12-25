import { listTaskAssignees, listTasks, tasksSummary, type TaskOut } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDayMonth,
  t,
  taskReason,
  taskTitle,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import {
  addTaskAction,
  changeTaskAction,
  doneTaskAction,
  reopenTaskAction,
} from "@/app/owner/tasks/actions";
import { Select } from "@/components/ui/Select";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, Card, EmptyState, PageHeader, StatusPill, btn, input } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";
import { DateField } from "@/components/DateField";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.nav.tasks"), robots: { index: false, follow: false } };
}

const VIEWS = ["today", "upcoming", "done"] as const;
type View = (typeof VIEWS)[number];
const REPEATS = ["none", "daily", "weekly", "monthly"] as const;
const SAVED = ["created", "updated", "done", "doneNext", "reopened"] as const;
const lbl = "flex min-w-0 flex-col gap-1";

/** Today's date in India, "YYYY-MM-DD" (the default due date). */
function istToday(): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
}

type Person = { id: string; name: string | null; role: "owner" | "warden" | "staff" };

function personText(locale: Locale, p: Person): string {
  return t(locale, "tasks.assignedTo", {
    name: p.name ?? t(locale, `role.${p.role}`),
    role: t(locale, `role.${p.role}`),
  });
}

function AssigneeSelect({
  locale,
  team,
  value,
}: {
  locale: Locale;
  team: Person[];
  value?: string | null;
}) {
  return (
    <Select
      name="assignee_id"
      defaultValue={value ?? ""}
      className={input}
      locale={locale}
      label={t(locale, "tasks.field.assignee")}
      options={[
        { value: "", label: t(locale, "tasks.anyone") },
        ...team.map((p) => ({ value: p.id, label: personText(locale, p) })),
      ]}
    />
  );
}

function RepeatSelect({ locale, value = "none" }: { locale: Locale; value?: string }) {
  return (
    <Select
      name="repeat"
      defaultValue={value}
      className={input}
      locale={locale}
      label={t(locale, "tasks.field.repeat")}
      options={REPEATS.map((r) => ({ value: r, label: t(locale, `tasks.repeat.${r}`) }))}
    />
  );
}

function TaskRow({
  task,
  locale,
  view,
  team,
}: {
  task: TaskOut;
  locale: Locale;
  view: View;
  team: Person[];
}) {
  const reason = taskReason(locale, task.reason_key, task.reason_params);
  const open = task.status === "open";
  const today = istToday();
  return (
    <li className="flex flex-col gap-2 border-b border-line py-3 last:border-b-0 sm:flex-row sm:items-start sm:justify-between sm:gap-4">
      <div className="flex min-w-0 flex-col gap-1">
        <p className="font-semibold break-words">{taskTitle(locale, task)}</p>
        <p className="flex flex-wrap items-center gap-2 text-small text-ink-muted">
          {open && task.overdue && (
            <StatusPill tone="issue">{t(locale, "tasks.overdue")}</StatusPill>
          )}
          {open && !task.overdue && (
            <span className="tabular-nums">
              {task.due_on === today
                ? t(locale, "tasks.dueToday")
                : t(locale, "tasks.dueOn", { date: formatDayMonth(locale, task.due_on) })}
            </span>
          )}
          {open && task.overdue && (
            <span className="tabular-nums">
              {t(locale, "tasks.dueOn", { date: formatDayMonth(locale, task.due_on) })}
            </span>
          )}
          {task.source === "system" && (
            <StatusPill tone="pending">{t(locale, "tasks.fromNivasGo")}</StatusPill>
          )}
          {task.repeat !== "none" && (
            <StatusPill tone="neutral">{t(locale, `tasks.repeat.${task.repeat}`)}</StatusPill>
          )}
        </p>
        {reason && <p className="text-small">{reason}</p>}
        <p className="text-small text-ink-muted">
          {!open && task.done_at
            ? task.done_by_name
              ? t(locale, "tasks.doneBy", {
                  name: task.done_by_name,
                  date: formatDayMonth(locale, task.done_at),
                })
              : t(locale, "tasks.closedByNivasGo", { date: formatDayMonth(locale, task.done_at) })
            : task.assignee
              ? personText(locale, task.assignee)
              : t(locale, "tasks.unassigned")}
        </p>
        {open && task.can_change && (
          <details className="text-small">
            <summary className="inline-flex min-h-11 cursor-pointer items-center font-medium text-ink underline underline-offset-4">
              {t(locale, "tasks.change")}
            </summary>
            <form
              action={changeTaskAction.bind(null, task.id)}
              className="mt-2 grid grid-cols-1 gap-3 sm:grid-cols-3"
            >
              <input type="hidden" name="view" value={view} />
              <label className={lbl}>
                <span className="font-medium">{t(locale, "tasks.field.due")}</span>
                <DateField
                  locale={locale}
                  name="due_on"
                  defaultValue={task.due_on}
                  className={input}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{t(locale, "tasks.field.assignee")}</span>
                <AssigneeSelect locale={locale} team={team} value={task.assignee?.id} />
              </label>
              {task.source !== "system" && (
                <label className={lbl}>
                  <span className="font-medium">{t(locale, "tasks.field.repeat")}</span>
                  <RepeatSelect locale={locale} value={task.repeat} />
                </label>
              )}
              <div className="sm:col-span-3">
                <button type="submit" className={btn.secondary}>
                  {t(locale, "tasks.saveChanges")}
                </button>
              </div>
            </form>
          </details>
        )}
      </div>
      {open && (
        <form action={doneTaskAction.bind(null, task.id)} className="shrink-0">
          <input type="hidden" name="view" value={view} />
          <button type="submit" className={`${btn.primary} w-full sm:w-auto`}>
            {t(locale, "tasks.markDone")}
          </button>
        </form>
      )}
      {!open && task.can_reopen && (
        <form action={reopenTaskAction.bind(null, task.id)} className="shrink-0">
          <input type="hidden" name="view" value={view} />
          <button type="submit" className={`${btn.secondary} w-full sm:w-auto`}>
            {t(locale, "tasks.reopen")}
          </button>
        </form>
      )}
    </li>
  );
}

/**
 * Tasks (docs/adr/0032 §3): today (overdue first), upcoming and done for the property being worked on. Owners
 * and wardens add, assign and change tasks; staff see and finish the tasks assigned to them.
 */
export default async function TasksPage({
  searchParams,
}: {
  searchParams: Promise<{
    view?: string;
    saved?: string;
    next?: string;
    error?: string;
    limit?: string;
  }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/tasks");
  const sp = await searchParams;
  const view: View = VIEWS.find((v) => v === sp.view) ?? "today";
  const saved = SAVED.find((s) => s === sp.saved);
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;
  const next = sp.next && /^\d{4}-\d{2}-\d{2}$/.test(sp.next) ? sp.next : null;
  const limit = sp.limit === "100" ? 100 : 30;
  const client = await sessionClient(WEB_SESSION);
  const property = ctx.property;
  const headers = property ? { "x-operator-id": property.operator_id } : undefined;
  const query = property ? { property_id: property.id } : {};

  const [list, summary, assignees] = property
    ? await Promise.all([
        listTasks({ client, headers, query: { ...query, view, limit } }),
        tasksSummary({ client, headers, query }),
        ctx.canManage
          ? listTaskAssignees({ client, headers })
          : Promise.resolve({ data: undefined }),
      ])
    : [{ data: undefined }, { data: undefined }, { data: undefined }];
  const team: Person[] = assignees.data?.items ?? [];
  const counts = summary.data;
  const tabCount: Record<View, number | null> = {
    today: counts ? counts.today + counts.overdue : null,
    upcoming: counts?.upcoming ?? null,
    done: null,
  };

  return (
    <OwnerShell ctx={ctx} locale={locale} active="tasks">
      <PageHeader
        title={t(locale, "oc.nav.tasks")}
        sub={ctx.canManage ? t(locale, "tasks.sub") : t(locale, "tasks.staffNote")}
        actions={
          ctx.canManage && property ? (
            <a href="#new-task" className={btn.brand}>
              {t(locale, "tasks.add")}
            </a>
          ) : undefined
        }
      />
      {saved && (
        <Alert tone="ok">
          {saved === "doneNext" && next
            ? t(locale, "tasks.saved.doneNext", { date: formatDayMonth(locale, next) })
            : t(locale, `tasks.saved.${saved}` as MessageKey)}
        </Alert>
      )}
      {error && <Alert tone="error">{errorMessage(locale, error)}</Alert>}

      {!property || !list.data ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <>
          <nav aria-label={t(locale, "oc.nav.tasks")} className="flex gap-2 overflow-x-auto">
            {VIEWS.map((v) => {
              const label = t(locale, `tasks.tab.${v}`);
              const n = tabCount[v];
              return (
                <Link
                  key={v}
                  href={`/owner/tasks?view=${v}`}
                  aria-current={view === v ? "page" : undefined}
                  className={`inline-flex min-h-11 shrink-0 items-center rounded-chip px-4 no-underline ${
                    view === v
                      ? "bg-ink font-semibold text-surface hover:text-surface"
                      : "bg-surface-subtle text-ink hover:bg-accent-tint"
                  }`}
                >
                  {n === null ? label : t(locale, "tasks.tabCount", { label, count: n })}
                </Link>
              );
            })}
          </nav>

          <Card>
            {list.data.items.length === 0 ? (
              <EmptyState text={t(locale, `tasks.empty.${view}`)} />
            ) : (
              <ul className="flex flex-col">
                {list.data.items.map((task) => (
                  <TaskRow key={task.id} task={task} locale={locale} view={view} team={team} />
                ))}
              </ul>
            )}
            {list.data.next_cursor && limit < 100 && (
              <Link href={`/owner/tasks?view=${view}&limit=100`} className={btn.secondary}>
                {t(locale, "tasks.more")}
              </Link>
            )}
          </Card>

          {ctx.canManage && (
            <Card title={t(locale, "tasks.addTitle")} id="new-task" icon="plus">
              <form
                action={addTaskAction.bind(null, property.id)}
                className="grid grid-cols-1 gap-3 md:grid-cols-2"
              >
                <input type="hidden" name="view" value={view} />
                <label className={`${lbl} md:col-span-2`}>
                  <span className="font-medium">{t(locale, "tasks.field.title")}</span>
                  <input
                    name="title"
                    required
                    minLength={2}
                    maxLength={120}
                    placeholder={t(locale, "tasks.field.titleHint")}
                    className={input}
                  />
                </label>
                <label className={lbl}>
                  <span className="font-medium">{t(locale, "tasks.field.due")}</span>
                  <DateField
                    locale={locale}
                    name="due_on"
                    required
                    defaultValue={istToday()}
                    className={input}
                  />
                </label>
                <label className={lbl}>
                  <span className="font-medium">{t(locale, "tasks.field.assignee")}</span>
                  <AssigneeSelect locale={locale} team={team} />
                </label>
                <label className={lbl}>
                  <span className="font-medium">{t(locale, "tasks.field.repeat")}</span>
                  <RepeatSelect locale={locale} />
                </label>
                <div className="flex items-end">
                  <button type="submit" className={`${btn.primary} w-full md:w-auto`}>
                    {t(locale, "tasks.save")}
                  </button>
                </div>
              </form>
            </Card>
          )}
        </>
      )}
    </OwnerShell>
  );
}
