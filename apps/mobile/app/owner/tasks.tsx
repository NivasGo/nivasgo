import {
  completeTask,
  listTasks,
  reopenTask,
  tasksSummary,
  type TaskOut,
  type TaskSummary,
} from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, taskReason, taskTitle } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { PropertyLine } from "@/PropertyLine";
import { useLocale } from "@/locale";
import { canSeeResidents, useOwner } from "@/owner";
import { Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

const VIEWS = ["today", "upcoming", "done"] as const;
type View_ = (typeof VIEWS)[number];

const istToday = () =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
const codeOf = (e: unknown) => (e as { code?: string } | undefined)?.code ?? "network_error";

/**
 * Tasks (docs/adr/0032 §3) for the chosen property: Today (overdue first), Upcoming, Done. Owners and wardens
 * add tasks; staff see and finish the ones assigned to them.
 */
export default function OwnerTasks() {
  const s = useScreenStyles();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property, role } = useOwner();
  const manage = canSeeResidents(role);
  const [view, setView] = useState<View_>("today");
  const [items, setItems] = useState<TaskOut[] | null>(null);
  const [counts, setCounts] = useState<TaskSummary | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState<string | null>(null);

  const load = useCallback(
    (which: View_ = view) => {
      if (!property) return;
      const query = { property_id: property.id };
      withAuth((client) => listTasks({ client, query: { ...query, view: which, limit: 50 } })).then(
        (r) => {
          if (r?.data) {
            setItems(r.data.items);
            setError(null);
          } else setError(codeOf(r?.error));
        },
      );
      withAuth((client) => tasksSummary({ client, query })).then(
        (r) => r?.data && setCounts(r.data),
      );
    },
    [property, withAuth, view],
  );
  useFocusEffect(useCallback(() => load(), [load]));

  const pick = (v: View_) => {
    setView(v);
    setItems(null);
    setMsg(null);
    load(v);
  };

  const done = async (task: TaskOut) => {
    setBusy(task.id);
    const r = await withAuth((client) => completeTask({ client, path: { task_id: task.id } }));
    setBusy(null);
    if (r?.data) {
      const next = r.data.next_task?.due_on;
      setMsg(
        next
          ? tr("tasks.saved.doneNext", { date: formatDayMonth(locale, next) })
          : tr("tasks.saved.done"),
      );
      load();
    } else setMsg(errorMessage(locale, codeOf(r?.error)));
  };

  // Undo "Mark done" within 24 hours (follow-up 5); the API decides who may.
  const reopen = async (task: TaskOut) => {
    setBusy(task.id);
    const r = await withAuth((client) => reopenTask({ client, path: { task_id: task.id } }));
    setBusy(null);
    if (r?.data) {
      setMsg(tr("tasks.saved.reopened"));
      load();
    } else setMsg(errorMessage(locale, codeOf(r?.error)));
  };

  const today = istToday();
  const tabLabel = (v: View_) => {
    const label = tr(`tasks.tab.${v}`);
    const n =
      v === "today"
        ? counts
          ? counts.today + counts.overdue
          : null
        : v === "upcoming"
          ? (counts?.upcoming ?? null)
          : null;
    return n === null ? label : tr("tasks.tabCount", { label, count: n });
  };

  return (
    <Screen
      title={tr("oc.nav.tasks")}
      back={false}
      brand
      right={<PropertyLine compact />}
      onRefresh={() => load()}
    >
      <Txt size="small" tone="secondary">
        {manage ? tr("tasks.sub") : tr("tasks.staffNote")}
      </Txt>
      {manage && (
        <Button
          label={tr("tasks.add")}
          onPress={() => router.navigate("/owner/task-new")}
          testID="tasks-add"
        />
      )}
      <View style={s.rowWrap}>
        {VIEWS.map((v) => (
          <Chip key={v} label={tabLabel(v)} selected={view === v} onPress={() => pick(v)} />
        ))}
      </View>
      {msg && <Note>{msg}</Note>}
      {error && !items && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={() => load()} />
      )}
      {!items && !error && <StateView state="loading" />}
      {items?.length === 0 && <StateView state="empty" message={tr(`tasks.empty.${view}`)} />}
      {items?.map((task) => {
        const reason = taskReason(locale, task.reason_key, task.reason_params);
        const open = task.status === "open";
        const who =
          !open && task.done_at
            ? task.done_by_name
              ? tr("tasks.doneBy", {
                  name: task.done_by_name,
                  date: formatDayMonth(locale, task.done_at),
                })
              : tr("tasks.closedByNivasGo", { date: formatDayMonth(locale, task.done_at) })
            : task.assignee
              ? tr("tasks.assignedTo", {
                  name: task.assignee.name ?? tr(`role.${task.assignee.role}`),
                  role: tr(`role.${task.assignee.role}`),
                })
              : tr("tasks.unassigned");
        const due = task.overdue
          ? `${tr("tasks.overdue")} · ${tr("tasks.dueOn", { date: formatDayMonth(locale, task.due_on) })}`
          : task.due_on === today
            ? tr("tasks.dueToday")
            : tr("tasks.dueOn", { date: formatDayMonth(locale, task.due_on) });
        return (
          <View key={task.id} style={s.panel}>
            <Txt weight="semibold">{taskTitle(locale, task)}</Txt>
            {open && (
              <Txt size="small" tone={task.overdue ? "danger" : "secondary"}>
                {[
                  due,
                  task.source === "system" ? tr("tasks.fromNivasGo") : null,
                  task.repeat !== "none" ? tr(`tasks.repeat.${task.repeat}`) : null,
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Txt>
            )}
            {reason ? <Txt size="small">{reason}</Txt> : null}
            <Txt size="small" tone="muted">
              {who}
            </Txt>
            {open && (
              <Button
                label={tr("tasks.markDone")}
                kind="secondary"
                disabled={busy === task.id}
                onPress={() => void done(task)}
              />
            )}
            {!open && task.can_reopen && (
              <Button
                label={tr("tasks.reopen")}
                kind="secondary"
                disabled={busy === task.id}
                onPress={() => void reopen(task)}
              />
            )}
          </View>
        );
      })}
    </Screen>
  );
}
