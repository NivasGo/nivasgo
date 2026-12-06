import { createTask, listTaskAssignees, type TaskPerson } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Field, Note, Screen, s } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, Txt } from "@/ui";

const REPEATS = ["none", "daily", "weekly", "monthly"] as const;
const DUE = [
  ["today", 0],
  ["tomorrow", 1],
  ["week", 7],
  ["month", 30],
] as const;

/** "YYYY-MM-DD" in India, `days` from today. */
function istDay(days: number): string {
  return new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(
    new Date(Date.now() + days * 86_400_000),
  );
}

/** Add task (docs/adr/0032 §3): what, when, who and how often. Owners and wardens. */
export default function NewTask() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [title, setTitle] = useState("");
  const [due, setDue] = useState<number>(0);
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
          due_on: istDay(due),
          assignee_id: assignee,
          repeat,
        },
      }),
    );
    setBusy(false);
    if (r?.data) {
      // Tab screens stay mounted: start the next one empty.
      setTitle("");
      setDue(0);
      setAssignee(null);
      setRepeat("none");
      setMsg(null);
      router.navigate("/owner/tasks");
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
      <View style={{ gap: 8 }}>
        <Txt size="small" weight="medium" tone="secondary">
          {tr("tasks.field.due")}
        </Txt>
        <View style={s.rowWrap}>
          {DUE.map(([key, days]) => (
            <Chip
              key={key}
              label={tr(`tasks.due.${key}`)}
              selected={due === days}
              onPress={() => setDue(days)}
            />
          ))}
        </View>
      </View>
      <View style={{ gap: 8 }}>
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
      <View style={{ gap: 8 }}>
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
