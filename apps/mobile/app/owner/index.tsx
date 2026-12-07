import {
  dashboard,
  ownerToday,
  propertyWaitlist,
  type Dashboard,
  type OwnerToday as Today,
  type WaitlistCount,
} from "@nivasgo/api-client";
import {
  badgeReasonText,
  errorMessage,
  formatDayMonth,
  formatPaise,
  taskReason,
  taskTitle,
  type MessageKey,
} from "@nivasgo/i18n";
import { type Href, Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { PropertyLine } from "@/PropertyLine";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { useOwner } from "@/owner";
import { usePush } from "@/push";
import { Note, QueueBanner, Row, Screen, s } from "@/screen";
import { useSession } from "@/session";
import { color, tokens } from "@/theme";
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

/**
 * Today (docs/adr/0032 §5; docs/design/screens/ownerapp/Today.dc.html): the three daily actions first, then
 * money in and out today, cash in hand, Pending rent, beds available, bills and claims, requests, this week.
 */
export default function OwnerToday() {
  const { locale, tr } = useLocale();
  const { user, withAuth } = useSession();
  const { properties, property, choose, role, error: propError, reload: reloadProps } = useOwner();
  const { run } = useOffline();
  const push = usePush();
  const [d, setD] = useState<Dashboard | null>(null);
  const [waitlist, setWaitlist] = useState<WaitlistCount[]>([]);
  const [day, setDay] = useState<Today | null>(null);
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
    withAuth((client) => ownerToday({ client, query: { property_id: property.id } })).then((r) =>
      setDay(r?.data ?? null),
    );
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
      {/* The property as one compact line (Srini, 2026-12-07), then the three daily actions, one equal-width row
          that never wraps (Srini, 2026-12-06). */}
      <PropertyLine />
      {property && (
        <View style={{ flexDirection: "row", gap: 8 }} accessibilityLabel={tr("today.actions")}>
          <BigAction
            label={tr("today.short.recordRent")}
            href="/owner/rent"
            primary
            testID="today-record-rent"
          />
          <BigAction
            label={tr("today.short.addExpense")}
            href="/owner/book-add"
            testID="today-add-expense"
          />
          <BigAction
            label={tr("today.short.addTask")}
            href="/owner/task-new"
            testID="today-add-task"
          />
        </View>
      )}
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
          {day && <TodayFigures day={day} tr={tr} />}
          {day?.tasks && (
            <View style={s.card}>
              <Row
                label={tr("oc.nav.tasks")}
                detail={tr("tasks.summary", { today: day.tasks.today, overdue: day.tasks.overdue })}
                onPress={() => router.push("/owner/tasks")}
              />
              {day.tasks.items.map((task) => {
                const reason = taskReason(locale, task.reason_key, task.reason_params);
                return (
                  <View key={task.id}>
                    <Txt weight="semibold">{taskTitle(locale, task)}</Txt>
                    <Txt size="small" tone={task.overdue ? "danger" : "muted"}>
                      {[task.overdue ? tr("tasks.overdue") : tr("tasks.dueToday"), reason]
                        .filter(Boolean)
                        .join(" · ")}
                    </Txt>
                  </View>
                );
              })}
            </View>
          )}
          {day?.complaints && (
            <View style={s.card} testID="today-complaints">
              <Row
                label={tr("cp.dash.title")}
                detail={
                  day.complaints.open === 0
                    ? tr("cp.dash.none")
                    : tr("cp.dash.count", { count: day.complaints.open })
                }
                onPress={() => router.navigate("/owner/complaints")}
              />
              {day.complaints.items.map((c) => (
                <View key={c.id}>
                  <Txt weight="semibold">
                    {tr(`cp.cat.${c.category}` as MessageKey)} · {tr("oc.room", { label: c.room })}
                  </Txt>
                  <Txt size="small" tone={c.open_days >= 3 ? "danger" : "muted"}>
                    {[
                      c.ref,
                      tr(`cp.status.${c.status}` as MessageKey),
                      c.open_days <= 0
                        ? tr("cp.openToday")
                        : c.open_days === 1
                          ? tr("cp.openForOne")
                          : tr("cp.openFor", { days: c.open_days }),
                    ].join(" · ")}
                  </Txt>
                </View>
              ))}
            </View>
          )}
          {!d.verified && (
            <View style={s.card}>
              <Txt weight="semibold" tone="warn">
                {tr("oc.kpi.badge")} · {tr("oc.badge.inactive")}
              </Txt>
              {d.badge_reasons[0] && (
                <Txt size="small">{badgeReasonText(locale, d.badge_reasons[0])}</Txt>
              )}
              <Row label={tr("oc.badge.fix")} onPress={() => router.push("/owner/compliance")} />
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

type Tr = (k: MessageKey, v?: Record<string, string | number>) => string;

/** A big daily action (≥ 64px high, half or a third of the row): Record rent, Add expense, Add task. */
function BigAction({
  label,
  href,
  primary,
  testID,
}: {
  label: string;
  href: Href;
  primary?: boolean;
  testID?: string;
}) {
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => router.push(href)}
      style={({ pressed }) => [
        {
          flex: 1,
          minHeight: tokens.touchTarget + 20,
          borderRadius: tokens.radius.control,
          paddingHorizontal: 8,
          paddingVertical: 8,
          alignItems: "center",
          justifyContent: "center",
        },
        primary
          ? { backgroundColor: color.ink }
          : { borderWidth: 1, borderColor: color["line-input"], backgroundColor: color.surface },
        pressed && { opacity: 0.7 },
      ]}
    >
      {/* One line: a long label (Telugu, large fonts) shrinks, never below 13px, instead of wrapping. */}
      <Txt
        weight="semibold"
        tone={primary ? "onPrimary" : "ink"}
        numberOfLines={1}
        adjustsFontSizeToFit
        minimumFontScale={13 / 17}
        style={{ textAlign: "center" }}
      >
        {label}
      </Txt>
    </Pressable>
  );
}

/** GET /v1/owner/today: a part the caller may not see is not sent and not shown. */
function TodayFigures({ day, tr }: { day: Today; tr: Tr }) {
  const { money, rent, beds, claims } = day;
  const diff = (p: number) =>
    p === 0
      ? tr("book.diff.zero")
      : tr(p < 0 ? "book.diff.short" : "book.diff.over", { amount: formatPaise(Math.abs(p)) });
  return (
    <>
      <View style={s.rowWrap}>
        {money && (
          <Kpi
            label={tr("today.money")}
            value={`${tr("today.in", { amount: formatPaise(money.in_paise) })}\n${tr("today.out", {
              amount: formatPaise(money.out_paise),
            })}`}
            detail={tr("today.moneyHelp")}
            onPress={() => router.push("/owner/book")}
          />
        )}
        {money && (
          <Kpi
            label={tr("book.cash")}
            value={formatPaise(money.cash_expected_paise)}
            detail={`${tr("today.cashExpected")}\n${
              money.last_count
                ? `${tr("book.lastCount", {
                    date: formatDayMonth(money.last_count.counted_on),
                    amount: formatPaise(money.last_count.counted_paise),
                  })} · ${diff(money.last_count.difference_paise)}`
                : tr("book.noCount")
            }`}
            onPress={() => router.push("/owner/cash-count")}
          />
        )}
        {rent && (
          <Kpi
            label={tr("oc.kpi.pending")}
            value={formatPaise(rent.pending_rent_paise)}
            detail={tr(
              rent.residents_with_pending === 1
                ? "oc.kpi.pendingDetailOne"
                : "oc.kpi.pendingDetail",
              {
                count: rent.residents_with_pending,
                due: formatPaise(rent.rent_due_this_month_paise),
              },
            )}
            onPress={() => router.push("/owner/rent")}
          />
        )}
        <Kpi
          label={tr("today.bedsAvailable")}
          value={String(beds.available)}
          detail={tr("today.bedsDetail", {
            occupied: beds.occupied,
            total: beds.total,
            held: beds.held,
            notice: beds.on_notice,
          })}
          onPress={() => router.push("/owner/beds")}
        />
      </View>
      {((money && money.bills_to_pay > 0) || (claims && claims.waiting > 0)) && (
        <View style={s.card}>
          {money && money.bills_to_pay > 0 && (
            <Row
              label={tr("book.billsSee")}
              detail={[
                tr("book.billsOpen", {
                  count: money.bills_to_pay,
                  amount: formatPaise(money.bills_to_pay_paise),
                }),
                money.bills_overdue > 0
                  ? tr("today.billsOverdue", { count: money.bills_overdue })
                  : "",
              ]
                .filter(Boolean)
                .join(" · ")}
              onPress={() => router.push("/owner/bills")}
            />
          )}
          {claims && claims.waiting > 0 && (
            <Row
              label={tr("today.claimsSee")}
              detail={tr("today.claims", {
                count: claims.waiting,
                amount: formatPaise(claims.waiting_paise),
              })}
              onPress={() => router.push("/owner/claims")}
            />
          )}
        </View>
      )}
    </>
  );
}

function Kpi({
  label,
  value,
  detail,
  onPress,
}: {
  label: string;
  value: string;
  detail: string;
  onPress?: () => void;
}) {
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      onPress={onPress}
      disabled={!onPress}
      style={[s.card, { flexGrow: 1, flexBasis: 150, minHeight: tokens.touchTarget }]}
    >
      <Txt size="small" tone="muted">
        {label}
      </Txt>
      <Txt weight="bold" size="h3">
        {value}
      </Txt>
      <Txt size="small" tone="secondary">
        {detail}
      </Txt>
    </Pressable>
  );
}
