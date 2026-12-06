import {
  dashboard,
  propertyWaitlist,
  listComplaints,
  tasksSummary,
  type Complaint,
  type Dashboard,
  type TaskSummary,
  type WaitlistCount,
} from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { useOwner } from "@/owner";
import { usePush } from "@/push";
import { Note, QueueBanner, Row, Screen, s } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

function greeting(): "morning" | "afternoon" | "evening" {
  const h = (new Date().getUTCHours() + 5.5) % 24; // IST
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

/** Where availability stands and why (the same steps as the web dashboard). */
function availabilityText(
  tr: (k: MessageKey, v?: Record<string, string | number>) => string,
  d: Dashboard,
) {
  if (!d.last_verified_at) return tr("oc.freshness.never");
  const date = formatDayMonth(d.last_verified_at);
  if (!d.listed || d.freshness === "fresh") return tr("oc.freshness.fresh", { date });
  if (d.freshness === "remind")
    return tr("oc.freshness.remind", {
      date,
      outOfDate: d.out_of_date_on ? formatDayMonth(d.out_of_date_on) : "",
    });
  if (d.freshness === "out_of_date")
    return tr("oc.freshness.outOfDate", {
      date,
      hides: d.hides_on ? formatDayMonth(d.hides_on) : "",
    });
  return tr("oc.freshness.hidden", { date });
}

function roomText(
  tr: (k: MessageKey, v?: Record<string, string | number>) => string,
  r: WaitlistCount,
) {
  return [
    r.sharing === 1 ? tr("sharing.single") : tr("sharing.n", { n: r.sharing }),
    r.ac ? tr("room.ac") : tr("room.nonAc"),
    r.attached_bath ? tr("room.attachedBath") : tr("room.commonBath"),
  ].join(" · ");
}

/** Today (docs/design/screens/ownerapp/Today.dc.html): beds, pending rent, requests, this week. */
export default function OwnerToday() {
  const { locale, tr } = useLocale();
  const { user, withAuth } = useSession();
  const { properties, property, choose, role, error: propError, reload: reloadProps } = useOwner();
  const { run } = useOffline();
  const push = usePush();
  const [d, setD] = useState<Dashboard | null>(null);
  const [waitlist, setWaitlist] = useState<WaitlistCount[]>([]);
  const [tasks, setTasks] = useState<TaskSummary | null>(null);
  const [complaints, setComplaints] = useState<{ items: Complaint[]; open: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);

  const load = useCallback(() => {
    if (!property) return;
    setLoading(true);
    withAuth((client) => dashboard({ client, path: { property_id: property.id } })).then((r) => {
      setLoading(false);
      if (r?.data) {
        setD(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
    withAuth((client) => propertyWaitlist({ client, path: { property_id: property.id } })).then(
      (r) => setWaitlist(r?.data ?? []),
    );
    withAuth((client) => tasksSummary({ client, query: { property_id: property.id } })).then((r) =>
      setTasks(r?.data ?? null),
    );
    withAuth((client) =>
      listComplaints({ client, query: { state: "open", property_id: property.id, limit: 3 } }),
    ).then((r) => setComplaints(r?.data ? { items: r.data.items, open: r.data.open_count } : null));
  }, [property, withAuth]);
  useFocusEffect(load);

  const confirm = async () => {
    if (!property || !d) return;
    const r = await run(
      { kind: "confirm_vacancy", propertyId: property.id },
      tr("oc.bedsUpToDate"),
    );
    setMsg(
      r.status === "sent"
        ? tr("oc.confirmed")
        : r.status === "queued"
          ? tr("app.queue.queued")
          : errorMessage(locale, r.code),
    );
    if (r.status === "sent") load();
  };

  const first = (user?.name ?? "").split(" ")[0] ?? "";
  if (role === "staff") return <Redirect href="/owner/beds" />; // staff: the bed map only
  return (
    <Screen
      title={tr(`oc.greeting.${greeting()}`, { name: first })}
      back={false}
      onRefresh={() => {
        reloadProps();
        load();
      }}
      refreshing={loading}
    >
      <QueueBanner />
      {properties && properties.length > 1 && (
        <View style={s.rowWrap} accessibilityLabel={tr("oc.switchProperty")}>
          {properties.map((p) => (
            <Chip
              key={p.id}
              label={p.name}
              selected={p.id === property?.id}
              onPress={() => choose(p.id)}
            />
          ))}
        </View>
      )}
      {properties && properties.length === 0 && <Note>{tr("oc.noProperty")}</Note>}
      {propError && !properties && (
        <StateView state="error" message={errorMessage(locale, propError)} onRetry={reloadProps} />
      )}
      {push.state === "off" && (
        <View style={s.card}>
          <Txt weight="semibold">{tr("app.push.title")}</Txt>
          <Txt size="small" tone="muted">
            {tr("app.push.ownerHelp")}
          </Txt>
          <Button
            label={tr("app.push.enable")}
            onPress={() => void push.enable()}
            kind="secondary"
          />
        </View>
      )}
      {error && !d && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!d && !error && property && <StateView state="loading" />}
      {d && (
        <>
          <View style={s.card}>
            <Txt size="small" tone={d.listed && d.freshness !== "fresh" ? "warn" : "secondary"}>
              {availabilityText(tr, d)}
            </Txt>
            <Button
              label={tr("oc.bedsUpToDate")}
              kind={d.listed && d.freshness !== "fresh" ? "primary" : "secondary"}
              onPress={() => void confirm()}
            />
          </View>
          {msg && <Note>{msg}</Note>}
          <View style={s.rowWrap}>
            <Kpi
              label={tr("oc.kpi.occupancy")}
              value={`${d.occupied_beds}/${d.total_beds}`}
              detail={tr("oc.kpi.occupancyDetail", {
                percent: d.total_beds ? Math.round((d.occupied_beds * 100) / d.total_beds) : 0,
                notices: d.on_notice,
              })}
            />
            <Kpi
              label={tr("oc.kpi.available")}
              value={String(d.available_beds)}
              detail={tr("oc.kpi.availableDetail", { held: d.held_beds })}
            />
            <Kpi
              label={tr("oc.kpi.pending")}
              value={formatPaise(d.pending_rent_paise)}
              detail={tr(
                d.residents_with_pending === 1 ? "oc.kpi.pendingDetailOne" : "oc.kpi.pendingDetail",
                {
                  count: d.residents_with_pending,
                  due: formatPaise(d.rent_due_this_month_paise),
                },
              )}
            />
          </View>
          {tasks && (
            <View style={s.card}>
              <Row
                label={tr("oc.nav.tasks")}
                detail={tr("tasks.summary", { today: tasks.today, overdue: tasks.overdue })}
                onPress={() => router.navigate("/owner/tasks")}
              />
            </View>
          )}
          {complaints && (
            <View style={s.card}>
              <Row
                label={tr("cp.dash.title")}
                detail={String(complaints.open)}
                onPress={() => router.navigate("/owner/complaints")}
              />
              {complaints.items.map((c) => (
                <Txt key={c.id} size="small" tone="secondary">
                  {tr(`cp.cat.${c.category}`)} · {tr("cp.where", { room: c.room, bed: c.bed })} ·{" "}
                  {c.open_days <= 0
                    ? tr("cp.openToday")
                    : c.open_days === 1
                      ? tr("cp.openForOne")
                      : tr("cp.openFor", { days: c.open_days })}
                </Txt>
              ))}
            </View>
          )}
          <View style={s.card}>
            <Row
              label={tr("oc.requestsWaiting")}
              detail={String(d.open_requests)}
              onPress={() => router.push("/owner/requests")}
            />
            {d.top_pending.length > 0 && (
              <>
                <Txt weight="semibold">{tr("oc.topPending")}</Txt>
                {d.top_pending.map((p) => (
                  <Row
                    key={p.stay_id}
                    label={`${p.room_label} ${p.bed_label} · ${p.first_name}`}
                    detail={formatPaise(p.pending_rent_paise)}
                    onPress={() => router.push(`/owner/resident/${p.stay_id}`)}
                  />
                ))}
              </>
            )}
          </View>
          {waitlist.length > 0 && (
            <View style={s.card}>
              <Txt weight="semibold">{tr("oc.waitlist.title")}</Txt>
              <Txt size="small" tone="muted">
                {tr("oc.waitlist.help")}
              </Txt>
              {waitlist.map((r) => (
                <View key={`${r.sharing}-${r.ac}-${r.attached_bath}`} style={s.rowWrap}>
                  <Txt style={{ flex: 1 }}>{roomText(tr, r)}</Txt>
                  <Txt weight="semibold">{tr("oc.waitlist.count", { count: r.waiting })}</Txt>
                </View>
              ))}
            </View>
          )}
          <View style={s.card}>
            <Txt weight="semibold">{tr("oc.thisWeek")}</Txt>
            {d.this_week.length === 0 && <Txt tone="muted">{tr("oc.nothingThisWeek")}</Txt>}
            {d.this_week.map((w, i) => (
              <Txt key={`${w.kind}-${i}`} size="small">
                {formatDayMonth(w.date)} ·{" "}
                {w.kind === "cctv_due"
                  ? tr("oc.week.cctv_due")
                  : w.kind === "document_expiring"
                    ? tr("oc.week.document_expiring", { doc: w.detail ?? "" })
                    : tr(`oc.week.${w.kind}` as MessageKey, {
                        room: `${w.room_label ?? ""} ${w.bed_label ?? ""}`.trim(),
                        name: w.first_name ?? "",
                      })}
              </Txt>
            ))}
          </View>
        </>
      )}
    </Screen>
  );
}

function Kpi({ label, value, detail }: { label: string; value: string; detail: string }) {
  return (
    <View style={[s.card, { flexGrow: 1, flexBasis: 150 }]}>
      <Txt size="small" tone="muted">
        {label}
      </Txt>
      <Txt weight="bold" size="h3">
        {value}
      </Txt>
      <Txt size="small" tone="secondary">
        {detail}
      </Txt>
    </View>
  );
}
