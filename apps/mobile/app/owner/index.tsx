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
  type Locale,
  formatPaise,
  type MessageKey,
} from "@nivasgo/i18n";
import { type Href, Redirect, router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Pressable, View } from "react-native";
import { Icon, IconTile, type IconName } from "@/Icon";
import { NeedsYouNow } from "@/NeedsYouNow";
import { PropertyLine } from "@/PropertyLine";
import { TodayFilter } from "@/TodayFilter";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import { useOwner } from "@/owner";
import { usePush } from "@/push";
import { Note, QueueBanner, Row, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, tokens, useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

function greeting(): "morning" | "afternoon" | "evening" {
  const h = (new Date().getUTCHours() + 5.5) % 24; // IST
  return h < 12 ? "morning" : h < 17 ? "afternoon" : "evening";
}

/** Where availability stands and why (the same steps as the web dashboard). */
function availabilityText(
  locale: Locale,
  tr: (k: MessageKey, v?: Record<string, string | number>) => string,
  d: Dashboard,
) {
  if (!d.last_verified_at) return tr("oc.freshness.never");
  const date = formatDayMonth(locale, d.last_verified_at);
  if (!d.listed || d.freshness === "fresh") return tr("oc.freshness.fresh", { date });
  if (d.freshness === "remind")
    return tr("oc.freshness.remind", {
      date,
      outOfDate: d.out_of_date_on ? formatDayMonth(locale, d.out_of_date_on) : "",
    });
  if (d.freshness === "out_of_date")
    return tr("oc.freshness.outOfDate", {
      date,
      hides: d.hides_on ? formatDayMonth(locale, d.hides_on) : "",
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
 * Today (docs/adr/0032 §5; docs/design/screens/ownerapp/Today.dc.html; Srini, owner experience pass 2026-12-07):
 * the three daily actions first, then "Needs you now" (one list by urgency, each item with its action), then
 * Pending rent, money in and out today, cash in hand, beds available, bills and claims, the waitlist, this week.
 */
export default function OwnerToday() {
  const { locale, tr } = useLocale();
  const { user, withAuth } = useSession();
  const { properties, property, role, error: propError, reload: reloadProps } = useOwner();
  const { run } = useOffline();
  const push = usePush();
  const s = useScreenStyles();
  const m = useMetrics();
  const [d, setD] = useState<Dashboard | null>(null);
  const [waitlist, setWaitlist] = useState<WaitlistCount[]>([]);
  const [day, setDay] = useState<Today | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [loading, setLoading] = useState(false);
  // Today shows every property unless one is picked in its own filter; the header line (PropertyLine), which
  // scopes the other screens, is not changed by it (Srini, request 2026-12-13). Not remembered across launches.
  const [filter, setFilter] = useState<string>("all");
  const many = (properties?.length ?? 0) > 1;
  const only = many ? properties?.find((x) => x.id === filter) : undefined;
  const all = many && !only;
  const about = only ?? property; // the property the single-property cards (this week, waitlist, badge) are about

  const load = useCallback(() => {
    if (!about) return;
    setLoading(true);
    withAuth((client) => dashboard({ client, path: { property_id: about.id } })).then((r) => {
      setLoading(false);
      if (r?.data) {
        setD(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
    withAuth((client) => propertyWaitlist({ client, path: { property_id: about.id } })).then((r) =>
      setWaitlist(r?.data ?? []),
    );
    withAuth((client) => ownerToday({ client, query: all ? {} : { property_id: about.id } })).then(
      (r) => setDay(r?.data ?? null),
    );
  }, [about, all, withAuth]);
  useFocusEffect(load);

  const confirm = async (propertyId: string) => {
    const r = await run({ kind: "confirm_vacancy", propertyId }, tr("oc.bedsUpToDate"));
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
      brand
      right={<PropertyLine compact />}
      onRefresh={() => {
        reloadProps();
        load();
      }}
      refreshing={loading}
    >
      {/* The property is one compact line in the header next to the logo (Srini, 2026-12-07; item 5), then the
          three daily actions, one equal-width row that never wraps (Srini, 2026-12-06). */}
      {property && (
        <View style={{ flexDirection: "row", gap: m.sm }} accessibilityLabel={tr("today.actions")}>
          <BigAction
            label={tr("today.short.recordRent")}
            href="/owner/rent"
            icon="rupee"
            primary
            testID="today-record-rent"
          />
          <BigAction
            label={tr("today.short.addExpense")}
            href="/owner/book-add"
            icon="wallet"
            testID="today-add-expense"
          />
          <BigAction
            label={tr("today.short.addTask")}
            href="/owner/task-new"
            icon="plus"
            testID="today-add-task"
          />
        </View>
      )}
      <QueueBanner />
      {many && properties && (
        <TodayFilter
          label={tr("today.showProperties")}
          allLabel={tr("today.allProperties")}
          properties={properties}
          current={only?.id ?? "all"}
          onPick={setFilter}
        />
      )}
      {properties && properties.length === 0 && <Note>{tr("oc.noProperty")}</Note>}
      {propError && !properties && (
        <StateView state="error" message={errorMessage(locale, propError)} onRetry={reloadProps} />
      )}
      {error && !d && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!d && !error && property && <StateView state="loading" />}
      {d && (
        <>
          {/* "We fitted your photos" (photo editor PR 5): while an automatic 4:3 crop is unchecked. */}
          {(day?.photos_to_check ?? 0) > 0 && (
            <View style={s.panel} testID="today-fitted-photos">
              <View style={{ flexDirection: "row", gap: m.md, alignItems: "flex-start" }}>
                <IconTile name="crop" size={m.tx(44)} />
                <View style={{ flex: 1, gap: m.xs }}>
                  <Txt weight="semibold">{tr("pe.fit.title")}</Txt>
                  <Txt size="small" tone="muted">
                    {tr("pe.fit.why")}
                  </Txt>
                </View>
              </View>
              <Button
                testID="today-check-crops"
                kind="primary"
                label={tr("pe.fit.cta")}
                onPress={() => router.push("/owner/check-crops")}
              />
            </View>
          )}
          {day && about && (
            <NeedsYouNow
              needs={day.needs_you_now}
              propertyId={about.id}
              allProperties={all}
              freshness={availabilityText(locale, tr, d)}
              freshnessPropertyId={about.id}
              onConfirmBeds={(id) => void confirm(id)}
              onChanged={load}
            />
          )}
          {msg && <Note>{msg}</Note>}
          {day && <TodayFigures day={day} tr={tr} locale={locale} />}
          {!d.verified && (
            <View style={s.panel}>
              <Txt weight="semibold" tone="warn">
                {tr("oc.kpi.badge")} · {tr("oc.badge.inactive")}
              </Txt>
              {d.badge_reasons[0] && (
                <Txt size="small">{badgeReasonText(locale, d.badge_reasons[0])}</Txt>
              )}
              <Row label={tr("oc.badge.fix")} onPress={() => router.push("/owner/compliance")} />
            </View>
          )}
          {waitlist.length > 0 && (
            <View style={s.panel}>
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
          <View style={s.panel}>
            <Txt weight="semibold">{tr("oc.thisWeek")}</Txt>
            {d.this_week.length === 0 && <Txt tone="muted">{tr("oc.nothingThisWeek")}</Txt>}
            {d.this_week.map((w, i) => (
              <Txt key={`${w.kind}-${i}`} size="small">
                {formatDayMonth(locale, w.date)} ·{" "}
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
      {push.state === "off" && (
        <View style={s.panel}>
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
    </Screen>
  );
}

type Tr = (k: MessageKey, v?: Record<string, string | number>) => string;

/** A big daily action (≥ 64px high, half or a third of the row): Record rent, Add expense, Add task. */
function BigAction({
  label,
  href,
  icon,
  primary,
  testID,
}: {
  label: string;
  href: Href;
  icon: IconName;
  primary?: boolean;
  testID?: string;
}) {
  const m = useMetrics();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={label}
      onPress={() => router.push(href)}
      style={({ pressed }) => [
        {
          flex: 1,
          minHeight: m.tx(tokens.touchTarget + 28),
          borderRadius: tokens.radius.photo,
          paddingHorizontal: m.sm,
          paddingVertical: m.sp(10),
          gap: m.xs,
          alignItems: "center",
          justifyContent: "center",
        },
        // Record rent is the key action: coral (Srini, item 5); the others are quiet tiles with a coral icon.
        primary
          ? { backgroundColor: color["accent-text"] }
          : { backgroundColor: color["surface-subtle"] },
        pressed && { opacity: 0.7 },
      ]}
    >
      <Icon name={icon} size={m.tx(20)} tint={primary ? color.surface : color["accent-text"]} />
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
function TodayFigures({ day, tr, locale }: { day: Today; tr: Tr; locale: Locale }) {
  const { money, rent, beds, claims } = day;
  const s = useScreenStyles();
  const diff = (p: number) =>
    p === 0
      ? tr("book.diff.zero")
      : tr(p < 0 ? "book.diff.short" : "book.diff.over", { amount: formatPaise(Math.abs(p)) });
  return (
    <>
      <View style={s.rowWrap}>
        {rent && (
          <Kpi
            icon="rupee"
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
        {money && (
          <Kpi
            icon="wallet"
            small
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
            icon="card"
            label={tr("book.cash")}
            value={formatPaise(money.cash_expected_paise)}
            detail={`${tr("today.cashExpected")}\n${
              money.last_count
                ? `${tr("book.lastCount", {
                    date: formatDayMonth(locale, money.last_count.counted_on),
                    amount: formatPaise(money.last_count.counted_paise),
                  })} · ${diff(money.last_count.difference_paise)}`
                : tr("book.noCount")
            }`}
            onPress={() => router.push("/owner/cash-count")}
          />
        )}
        <Kpi
          icon="pg"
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
        <View style={s.panel}>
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

/** A figure: quiet label with a brand-tinted icon, the number large (Srini, item 5), then the detail. */
function Kpi({
  label,
  value,
  detail,
  onPress,
  icon,
  small,
}: {
  label: string;
  value: string;
  detail: string;
  onPress?: () => void;
  icon: IconName;
  /** A two-line value (money in and out): one step smaller. */
  small?: boolean;
}) {
  const s = useScreenStyles();
  const m = useMetrics();
  return (
    <Pressable
      accessibilityRole={onPress ? "button" : undefined}
      onPress={onPress}
      disabled={!onPress}
      style={[s.panel, { flexGrow: 1, flexBasis: m.tx(150), minHeight: tokens.touchTarget }]}
    >
      <View style={{ flexDirection: "row", alignItems: "center", gap: m.sm }}>
        <IconTile name={icon} size={m.tx(28)} />
        <Txt size="small" weight="medium" tone="muted" style={{ flexShrink: 1 }}>
          {label}
        </Txt>
      </View>
      <Txt weight="bold" size={small ? "h3" : "h2"}>
        {value}
      </Txt>
      <Txt size="small" tone="secondary">
        {detail}
      </Txt>
    </Pressable>
  );
}
