import {
  assignComplaint,
  getComplaint,
  listComplaints,
  listTaskAssignees,
  updateComplaint,
  type Complaint,
  type TaskPerson,
} from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, formatTime } from "@nivasgo/i18n";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useEffect, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { canSeeResidents, useOwner } from "@/owner";
import { Field, Note, Row, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

const STATES = ["open", "done"] as const;
type State = (typeof STATES)[number];
const OPEN = ["open", "assigned", "in_progress", "reopened"];
const codeOf = (e: unknown) => (e as { code?: string } | undefined)?.code ?? "network_error";

/**
 * Complaints (docs/adr/0032 §4): open ones oldest first with how long each has been open, then resolved and
 * closed. Owners and wardens assign, update and close; staff see the ones assigned to them (room and bed only)
 * and mark them in progress or resolved.
 */
export default function OwnerComplaints() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property, role } = useOwner();
  const manage = canSeeResidents(role);
  const [state, setState] = useState<State>("open");
  const [items, setItems] = useState<Complaint[] | null>(null);
  const [openCount, setOpenCount] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [open, setOpen] = useState<Complaint | null>(null);
  const [team, setTeam] = useState<TaskPerson[]>([]);
  const [note, setNote] = useState("");
  const [busy, setBusy] = useState(false);

  const load = useCallback(
    (which: State = state) => {
      if (!property) return;
      withAuth((client) =>
        listComplaints({ client, query: { state: which, property_id: property.id, limit: 50 } }),
      ).then((r) => {
        if (r?.data) {
          setItems(r.data.items);
          setOpenCount(r.data.open_count);
          setError(null);
        } else setError(codeOf(r?.error));
      });
      if (manage)
        withAuth((client) => listTaskAssignees({ client })).then(
          (r) => r?.data && setTeam(r.data.items),
        );
    },
    [property, withAuth, state, manage],
  );
  useFocusEffect(useCallback(() => load(), [load]));

  const pick = (v: State) => {
    setState(v);
    setItems(null);
    setOpen(null);
    load(v);
  };

  const show = async (id: string) => {
    const r = await withAuth((client) => getComplaint({ client, path: { complaint_id: id } }));
    if (r?.data) {
      setOpen(r.data);
      setNote("");
      setMsg(null);
    }
  };
  // Today's "Assign" or "Open" on a complaint opens it here (?id=).
  const { id: openId } = useLocalSearchParams<{ id?: string }>();
  useEffect(() => {
    if (!openId) return;
    let live = true;
    withAuth((client) => getComplaint({ client, path: { complaint_id: openId } })).then((r) => {
      if (live && r?.data) setOpen(r.data);
    });
    return () => {
      live = false;
    };
  }, [openId, withAuth]);

  const after = (r: { data?: Complaint; error?: unknown } | null | undefined) => {
    setBusy(false);
    if (r?.data) {
      setOpen(r.data);
      setNote("");
      setMsg(tr("cp.updated"));
      load();
    } else setMsg(errorMessage(locale, codeOf(r?.error)));
  };

  const assign = async (c: Complaint, personId: string) => {
    setBusy(true);
    after(
      await withAuth((client) =>
        assignComplaint({
          client,
          path: { complaint_id: c.id },
          body: { assignee_id: personId, note: note.trim() || null },
        }),
      ),
    );
  };

  const update = async (c: Complaint, status: "in_progress" | "resolved" | "closed") => {
    setBusy(true);
    after(
      await withAuth((client) =>
        updateComplaint({
          client,
          path: { complaint_id: c.id },
          body: { status, note: note.trim() || null },
        }),
      ),
    );
  };

  const where = (c: Complaint) =>
    c.resident_first_name
      ? tr("cp.whereWho", { room: c.room, bed: c.bed, name: c.resident_first_name })
      : tr("cp.where", { room: c.room, bed: c.bed });
  const age = (c: Complaint) =>
    c.open_days <= 0
      ? tr("cp.openToday")
      : c.open_days === 1
        ? tr("cp.openForOne")
        : tr("cp.openFor", { days: c.open_days });

  return (
    <Screen title={tr("oc.nav.complaints")} onRefresh={() => load()}>
      {!manage && (
        <Txt size="small" tone="secondary">
          {tr("cp.staffNote")}
        </Txt>
      )}
      <View style={s.rowWrap}>
        {STATES.map((v) => (
          <Chip
            key={v}
            label={
              v === "open" && openCount !== null
                ? tr("tasks.tabCount", { label: tr("cp.tab.open"), count: openCount })
                : tr(`cp.tab.${v}`)
            }
            selected={state === v}
            onPress={() => pick(v)}
          />
        ))}
      </View>
      {msg && <Note>{msg}</Note>}
      {error && !items && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={() => load()} />
      )}
      {!items && !error && <StateView state="loading" />}
      {open && (
        <View style={s.panel}>
          <Txt weight="semibold">
            {tr(`cp.cat.${open.category}`)} · {where(open)}
          </Txt>
          <Txt size="small" tone="muted">
            {open.ref} · {tr(`cp.status.${open.status}`)}
            {OPEN.includes(open.status) ? ` · ${age(open)}` : ""}
          </Txt>
          <Txt>{open.description}</Txt>
          <Txt size="small" tone="muted">
            {open.assignee
              ? tr("cp.assignedTo", {
                  name: open.assignee.name ?? tr(`role.${open.assignee.role}`),
                })
              : tr("cp.notAssigned")}
          </Txt>
          <Txt weight="semibold">{tr("cp.timeline")}</Txt>
          {(open.events ?? []).map((e, i) => (
            <View key={i} style={{ gap: m.sp(2) }}>
              <Txt weight="medium">{tr(`cp.status.${e.status}`)}</Txt>
              <Txt size="small" tone="muted">
                {e.by_name
                  ? tr("cp.byName", { name: e.by_name, role: tr(`cp.by.${e.by_role}`) })
                  : e.by_role === "resident"
                    ? tr("cp.by.residentOwnerView")
                    : tr(`cp.by.${e.by_role}`)}{" "}
                · {formatDayMonth(locale, e.at)}, {formatTime(new Date(e.at))}
              </Txt>
              {e.note ? <Txt size="small">{e.note}</Txt> : null}
            </View>
          ))}
          {(OPEN.includes(open.status) || (manage && open.status === "resolved")) && (
            <>
              <Field label={tr("cp.note")} value={note} onChange={setNote} maxLength={500} />
              {manage && OPEN.includes(open.status) && team.length > 0 && (
                <>
                  <Txt size="small" weight="medium" tone="secondary">
                    {tr("cp.assignTo")}
                  </Txt>
                  <View style={s.rowWrap}>
                    {team.map((p) => (
                      <Chip
                        key={p.id}
                        label={p.name ?? tr(`role.${p.role}`)}
                        selected={open.assignee?.id === p.id}
                        onPress={() => void assign(open, p.id)}
                      />
                    ))}
                  </View>
                </>
              )}
              {OPEN.includes(open.status) && open.status !== "in_progress" && (
                <Button
                  label={tr("cp.markInProgress")}
                  onPress={() => void update(open, "in_progress")}
                  kind="secondary"
                  disabled={busy}
                />
              )}
              {OPEN.includes(open.status) && (
                <Button
                  label={tr("cp.markResolved")}
                  onPress={() => void update(open, "resolved")}
                  disabled={busy}
                />
              )}
              {manage && (
                <Button
                  label={tr("cp.close")}
                  onPress={() => void update(open, "closed")}
                  kind="secondary"
                  disabled={busy}
                />
              )}
            </>
          )}
        </View>
      )}
      {items && (
        <View style={s.panel}>
          {items.length === 0 && (
            <Txt tone="muted">{tr(state === "open" ? "cp.noneOpen" : "cp.noneDone")}</Txt>
          )}
          {items.map((c) => (
            <Row
              key={c.id}
              label={`${tr(`cp.cat.${c.category}`)} · ${where(c)}`}
              detail={`${tr(`cp.status.${c.status}`)} · ${
                state === "open" ? age(c) : formatDayMonth(locale, c.created_at)
              }`}
              onPress={() => void show(c.id)}
            />
          ))}
        </View>
      )}
    </Screen>
  );
}
