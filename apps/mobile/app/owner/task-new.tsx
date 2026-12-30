import { createTask, listTaskAssignees, type TaskPerson } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { DatePicker } from "@/DatePicker";
import { istToday } from "@/date-core";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, Chip, Txt } from "@/ui";

const REPEATS = ["none", "daily", "weekly", "monthly"] as const;
const DUE = [
  ["tasks.due.today", 0],
  ["tasks.due.tomorrow", 1],
  ["tasks.due.week", 7],
  ["tasks.due.month", 30],
] as const;

/**
 * Add task (docs/adr/0032 §3): what, when, who and how often. Owners and wardens. The due date comes from quick
 * choices or a calendar, never typed (daily-ops follow-ups 2026-12-08).
 */
export default function NewTask() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<string>(() => istToday());
  const [assignee, setAssignee] = useState<string | null>(null);
  const [repeat, setRepeat] = useState<(typeof REPEATS)[number]>("none");
  const [team, setTeam] = useState<TaskPerson[]>([]);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    withAuth((client) => listTaskAssignees({ client })).then(
      (r) => r?.data && setTeam(r.data.items),
    );
  }, [withAuth]);

  const save = async () => {
    if (!property || title.trim().length < 2) {
      setMsg(errorMessage(locale, "validation_failed"));
      return;
    }
    setBusy(true);
    const r = await withAuth((client) =>
      createTask({
        client,
        body: {
          property_id: property.id,
          title: title.trim(),
          due_on: due,
          assignee_id: assignee,
          repeat,
        },
      }),
    );
    setBusy(false);
    if (r?.data) {
      // Tab screens stay mounted: start the next one empty.
      setTitle("");
      setDue(istToday());
      setAssignee(null);
      setRepeat("none");
      setMsg(null);
      // replace: the sent form leaves the back history.
      router.replace("/owner/tasks");
    } else
      setMsg(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
  };

  return (
    <Screen title={tr("tasks.addTitle")}>
      <Field
        label={tr("tasks.field.title")}
        value={title}
        onChange={setTitle}
        maxLength={120}
        placeholder={tr("tasks.field.titleHint")}
        testID="task-title"
      />
      <DatePicker
        label={tr("tasks.field.due")}
        value={due}
        onChange={setDue}
        min={istToday()}
        quick={DUE}
        testID="task-due"
      />
      <View style={{ gap: m.sm }}>
        <Txt size="small" weight="medium" tone="secondary">
          {tr("tasks.field.assignee")}
        </Txt>
        <View style={s.rowWrap}>
          <Chip
            label={tr("tasks.anyone")}
            selected={assignee === null}
            onPress={() => setAssignee(null)}
          />
          {team.map((p) => (
            <Chip
              key={p.id}
              label={tr("tasks.assignedTo", {
                name: p.name ?? tr(`role.${p.role}`),
                role: tr(`role.${p.role}`),
              })}
              selected={assignee === p.id}
              onPress={() => setAssignee(p.id)}
            />
          ))}
        </View>
      </View>
      <View style={{ gap: m.sm }}>
        <Txt size="small" weight="medium" tone="secondary">
          {tr("tasks.field.repeat")}
        </Txt>
        <View style={s.rowWrap}>
          {REPEATS.map((r) => (
            <Chip
              key={r}
              label={tr(`tasks.repeat.${r}`)}
              selected={repeat === r}
              onPress={() => setRepeat(r)}
            />
          ))}
        </View>
      </View>
      {msg && <Note tone="danger">{msg}</Note>}
      <Button
        label={tr("tasks.save")}
        onPress={() => void save()}
        disabled={busy}
        testID="task-save"
      />
    </Screen>
  );
}
