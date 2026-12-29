import {
  completeTask,
  ownerCompleteVisit,
  ownerConfirmVisit,
  ownerDeclineBooking,
  ownerDeclineVisit,
  ownerVisitNoShow,
  remindPendingRent,
  type NeedsItem,
  type NeedsYouNow as Needs,
} from "@nivasgo/api-client";
import {
  errorMessage,
  formatDateTime,
  formatDayMonth,
  formatPaise,
  t,
  taskReason,
  taskTitle,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { router } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { AcceptButton } from "@/AcceptSheet";
import { IconTile } from "@/Icon";
import { RemindButton } from "@/RemindButton";
import { RefundButton } from "@/RefundSheet";
import { UpiPaymentActions } from "@/UpiPaymentActions";
import { useLocale } from "@/locale";
import { useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, useMetrics } from "@/theme";
import { Button, Chip, Txt } from "@/ui";

const DECLINE = ["decline.bed_taken", "decline.dates", "decline.visit_first"] as const;
const MORE: Record<NeedsItem["kind"], MessageKey> = {
  request: "owner.requestsTitle",
  visit_check: "owner.requestsTitle",
  upi_payment: "uo.title",
  upi_refund: "uo.late.title",
  unpaid_rent: "oc.kpi.pending",
  task: "oc.nav.tasks",
  complaint: "cp.dash.title",
  confirm_beds: "oc.nav.beds",
};
type Result = { data?: unknown; error?: unknown } | null | undefined;

/**
 * A request to book says who and what (Srini, owner walk fixes 2026-12-07, item 2): "Kiran · IT employee ·
 * 3 sharing · ₹7,500" (rent per bed / month); a missing part is left out. Same as the web.
 */
export function requestToBookTitle(
  locale: Locale,
  r: {
    first_name?: string | null;
    occupation?: string | null;
    sharing?: number | null;
    rent_paise?: number | null;
  },
): string {
  const sharing =
    r.sharing == null
      ? ""
      : r.sharing === 1
        ? t(locale, "sharing.single")
        : t(locale, "sharing.n", { n: r.sharing });
  return [
    r.first_name,
    r.occupation,
    sharing,
    r.rent_paise != null ? formatPaise(r.rent_paise) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

/** Minutes ticking for the reply countdowns (every 30 s, like the web). */
function useNow(): number {
  const [now, setNow] = useState(() => Date.now());
  useEffect(() => {
    const timer = setInterval(() => setNow(Date.now()), 30_000);
    return () => clearInterval(timer);
  }, []);
  return now;
}

/**
 * Needs you now (Srini, owner experience pass 2026-12-07; docs/adr/0032 §5): the first card on Today, one list in
 * the API's order of urgency, each item with its action. First names, rooms and readable references only.
 */
export function NeedsYouNow({
  needs,
  propertyId,
  allProperties = false,
  freshness,
  freshnessPropertyId,
  onConfirmBeds,
  onChanged,
}: {
  needs: Needs;
  /** The property "Remind all" works on; with every property shown there is no such button (each row has Remind). */
  propertyId: string;
  /** Today shows all properties: each item says which one it is at. */
  allProperties?: boolean;
  /** "Beds last confirmed on …": the detail of the daily check, for the property it is about. */
  freshness?: string;
  freshnessPropertyId?: string;
  onConfirmBeds: (propertyId: string) => void;
  onChanged: () => void;
}) {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const now = useNow();
  const s = useScreenStyles();
  const m = useMetrics();
  const [busy, setBusy] = useState(false);
  const [msg, setMsg] = useState<string | null>(null);
  const [declining, setDeclining] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const unpaid = needs.items.filter((i) => i.kind === "unpaid_rent");
  const canRemind = !allProperties && unpaid.some((i) => i.actions.includes("remind_all"));

  const act = async (fn: () => Promise<Result>, done?: string) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (r?.data) {
      setMsg(done ?? null);
      setDeclining(null);
      onChanged();
    } else setMsg(errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? ""));
  };

  const left = (until: string) => {
    const ms = Math.max(0, new Date(until).getTime() - now);
    return tr("nyn.replyIn", {
      time: tr("duration.hm", {
        h: Math.floor(ms / 3_600_000),
        m: Math.floor((ms % 3_600_000) / 60_000),
      }),
    });
  };

  const body = (item: NeedsItem) => {
    switch (item.kind) {
      case "request": {
        const booking = item.request_kind === "booking";
        const when = booking
          ? item.move_in_date
            ? tr("nyn.moveIn", { date: formatDayMonth(locale, item.move_in_date) })
            : ""
          : item.slot_at
            ? formatDayMonth(locale, item.slot_at)
            : "";
        return {
          title: booking
            ? requestToBookTitle(locale, item)
            : tr("nyn.request.visit", { name: item.first_name ?? "" }),
          detail: [
            booking ? tr("nyn.requestToBook") : "",
            item.deadline ? left(item.deadline) : "",
            when,
            item.ref,
          ]
            .filter(Boolean)
            .join(" · "),
          urgent: true,
          actions: (
            <>
              {booking ? (
                <AcceptButton
                  disabled={busy}
                  holdHours={needs.hold_hours}
                  onChanged={onChanged}
                  request={{
                    id: item.id,
                    firstName: item.first_name ?? "",
                    occupation: item.occupation,
                    sharing: item.sharing,
                    ac: item.ac,
                    attachedBath: item.attached_bath,
                    rentPaise: item.rent_paise,
                    moveInDate: item.move_in_date,
                    bookingAmountPaise: item.booking_amount_paise,
                  }}
                />
              ) : (
                <Button
                  label={tr("nyn.confirm")}
                  disabled={busy}
                  onPress={() =>
                    act(() =>
                      withAuth((client) =>
                        ownerConfirmVisit({ client, path: { visit_id: item.id } }),
                      ),
                    )
                  }
                />
              )}
              <Button
                kind="secondary"
                label={tr("owner.decline")}
                disabled={busy}
                onPress={() => {
                  setDeclining(declining === item.id ? null : item.id);
                  setReason(tr(DECLINE[0]));
                }}
              />
            </>
          ),
          extra:
            declining === item.id ? (
              <View style={{ gap: m.sm }}>
                <Txt size="label" weight="semibold">
                  {tr("owner.declineWhy")}
                </Txt>
                <View style={s.rowWrap}>
                  {DECLINE.map((k) => (
                    <Chip
                      key={k}
                      label={tr(k)}
                      selected={reason === tr(k)}
                      onPress={() => setReason(tr(k))}
                    />
                  ))}
                </View>
                <Button
                  label={tr("owner.decline")}
                  disabled={busy || reason.trim().length < 3}
                  onPress={() =>
                    act(() =>
                      withAuth((client) =>
                        booking
                          ? ownerDeclineBooking({
                              client,
                              path: { booking_id: item.id },
                              body: { reason },
                            })
                          : ownerDeclineVisit({
                              client,
                              path: { visit_id: item.id },
                              body: { reason },
                            }),
                      ),
                    )
                  }
                />
              </View>
            ) : null,
        };
      }
      case "upi_payment": {
        // The UPI ID is never shown here; the reference and the payer's UPI reference help find it in a UPI app.
        const amount = formatPaise(item.amount_paise ?? 0);
        const says = item.says_paid_at
          ? tr("uo.says", { when: formatDateTime(locale, item.says_paid_at) })
          : tr("uo.notPaidYet");
        return {
          title: tr("uo.nyn.title", {
            name: item.first_name ?? "",
            what: tr(`uo.what.${item.purpose ?? "rent"}` as MessageKey),
            amount,
          }),
          detail: [
            item.ref,
            says,
            item.upi_ref ? tr("uo.upiRef", { ref: item.upi_ref }) : tr("uo.noRef"),
            item.deadline
              ? tr("uo.holdUntil", { when: formatDateTime(locale, item.deadline) })
              : "",
          ]
            .filter(Boolean)
            .join(" · "),
          urgent: false,
          actions: item.actions.includes("received") ? (
            <UpiPaymentActions
              paymentId={item.id}
              payerName={item.first_name ?? ""}
              payerRef={item.ref ?? ""}
              amountPaise={item.amount_paise ?? 0}
              onChanged={onChanged}
              onMessage={setMsg}
            />
          ) : null,
        };
      }
      case "upi_refund": {
        // Refund due (UPI booking amount holding no booking): on Today until recorded; owners only (the API decides).
        const days = item.days ?? 0;
        return {
          title: tr("uo.due.title", {
            amount: formatPaise(item.amount_paise ?? 0),
            name: item.first_name ?? "",
          }),
          detail: [
            days <= 0
              ? tr("uo.due.today")
              : days === 1
                ? tr("uo.due.oneDay")
                : tr("uo.due.days", { days }),
            item.ref,
            item.escalated ? tr("uo.due.escalated") : "",
          ]
            .filter(Boolean)
            .join(" · "),
          urgent: days >= 2,
          actions: item.actions.includes("record_refund") ? (
            <RefundButton
              paymentId={item.id}
              payerName={item.first_name ?? ""}
              amountPaise={item.amount_paise ?? 0}
              ready={["booking_cancelled", "no_bed_held"]}
              preset={item.refund_reason ?? undefined}
              onChanged={onChanged}
              onMessage={setMsg}
            />
          ) : null,
        };
      }
      case "visit_check":
        return {
          title: tr("nyn.visitCheck", { name: item.first_name ?? "" }),
          detail: [item.slot_at ? formatDateTime(locale, item.slot_at) : "", item.ref]
            .filter(Boolean)
            .join(" · "),
          urgent: true,
          actions: (
            <>
              <Button
                label={tr("visit.happened.yes")}
                disabled={busy}
                onPress={() =>
                  act(() =>
                    withAuth((client) =>
                      ownerCompleteVisit({ client, path: { visit_id: item.id } }),
                    ),
                  )
                }
              />
              <Button
                kind="secondary"
                label={tr("visit.happened.no")}
                disabled={busy}
                onPress={() =>
                  act(() =>
                    withAuth((client) => ownerVisitNoShow({ client, path: { visit_id: item.id } })),
                  )
                }
              />
            </>
          ),
        };
      case "unpaid_rent":
        return {
          title: tr("nyn.unpaid", { name: item.first_name ?? "" }),
          detail: tr("nyn.unpaidDetail", {
            amount: formatPaise(item.amount_paise ?? 0),
            room: item.room ?? "",
            date: item.unpaid_since ? formatDayMonth(locale, item.unpaid_since) : "",
          }),
          urgent: (item.days ?? 0) > 5,
          actions:
            item.actions.includes("record_rent") || item.actions.includes("remind_all") ? (
              <>
                {item.actions.includes("record_rent") && (
                  <Button
                    label={tr("today.recordRent")}
                    onPress={() =>
                      router.push({ pathname: "/owner/rent", params: { stay: item.id } })
                    }
                  />
                )}
                {/* Remind: their own reminder on WhatsApp (owner walk fixes 2026-12-07). */}
                {item.actions.includes("remind_all") && (
                  <RemindButton stayId={item.id} name={item.first_name ?? ""} onError={setMsg} />
                )}
              </>
            ) : null,
        };
      case "task": {
        if (!item.task) return null;
        const days = item.days ?? 0;
        const due =
          days <= 0
            ? tr("tasks.dueToday")
            : days === 1
              ? tr("nyn.overdueOne")
              : tr("nyn.overdueDays", { days });
        return {
          title: taskTitle(locale, item.task),
          detail: [due, taskReason(locale, item.task.reason_key, item.task.reason_params)]
            .filter(Boolean)
            .join(" · "),
          urgent: days > 0,
          actions: item.actions.includes("mark_done") ? (
            <Button
              kind="secondary"
              label={tr("nyn.done")}
              disabled={busy}
              onPress={() =>
                act(() =>
                  withAuth((client) => completeTask({ client, path: { task_id: item.id } })),
                )
              }
            />
          ) : null,
        };
      }
      case "complaint": {
        const assign = item.actions.includes("assign");
        const days = item.days ?? 0;
        return {
          title: tr(`cp.cat.${item.category}` as MessageKey),
          detail: [
            tr("oc.room", { label: item.room ?? "" }),
            item.ref,
            item.complaint_status ? tr(`cp.status.${item.complaint_status}` as MessageKey) : "",
            days <= 0
              ? tr("cp.openToday")
              : days === 1
                ? tr("cp.openForOne")
                : tr("cp.openFor", { days }),
          ]
            .filter(Boolean)
            .join(" · "),
          urgent: days >= 3,
          actions: (
            <Button
              kind={assign ? "primary" : "secondary"}
              label={tr(assign ? "cp.assign" : "nyn.open")}
              onPress={() =>
                router.push({ pathname: "/owner/complaints", params: { id: item.id } })
              }
            />
          ),
        };
      }
      case "confirm_beds":
        return {
          title: tr("nyn.confirmBeds"),
          detail:
            (item.property_id === freshnessPropertyId ? freshness : undefined) ??
            tr("nyn.confirmBedsHelp"),
          urgent: false,
          actions: (
            <Button
              kind="secondary"
              label={tr("oc.bedsUpToDate")}
              onPress={() => onConfirmBeds(item.property_id)}
            />
          ),
        };
    }
  };

  return (
    <View style={s.panel} testID="today-needs-you-now">
      <View style={{ flexDirection: "row", alignItems: "center", gap: m.sp(10) }}>
        <IconTile name="bell" size={m.tx(32)} />
        <Txt weight="bold" size="h3" accessibilityRole="header">
          {tr("nyn.title")}
        </Txt>
      </View>
      {needs.items.length === 0 && <Txt tone="muted">{tr("nyn.empty")}</Txt>}
      {needs.items.map((item, i) => {
        const b = body(item);
        if (!b) return null;
        // nyn-<kind>-<n>: the n-th item of that kind (Maestro scrolls to the first complaint).
        const nth = needs.items.slice(0, i).filter((x) => x.kind === item.kind).length;
        return (
          <View
            key={`${item.kind}-${item.id}`}
            testID={`nyn-${item.kind}-${nth}`}
            style={{
              gap: m.sm,
              paddingTop: i === 0 ? 0 : m.sp(10),
              borderTopWidth: i === 0 ? 0 : 1,
              borderTopColor: color.line,
            }}
          >
            <View>
              {allProperties && (
                <Txt size="small" tone="muted" testID={`nyn-property-${i}`}>
                  {item.property_name}
                </Txt>
              )}
              <Txt weight="semibold">{b.title}</Txt>
              {b.detail ? (
                <Txt size="small" tone={b.urgent ? "warn" : "muted"}>
                  {b.detail}
                </Txt>
              ) : null}
            </View>
            {b.actions && <View style={s.rowWrap}>{b.actions}</View>}
            {"extra" in b && b.extra}
          </View>
        );
      })}
      {Object.entries(needs.more).map(([kind, n]) =>
        n ? (
          <Txt key={kind} size="small" tone="muted">
            {tr("nyn.more", { count: n })} · {tr(MORE[kind as NeedsItem["kind"]])}
          </Txt>
        ) : null,
      )}
      {canRemind && (
        <Button
          kind="secondary"
          label={tr("oc.remindAll")}
          disabled={busy}
          onPress={() =>
            act(
              () =>
                withAuth((client) =>
                  remindPendingRent({ client, body: { property_id: propertyId } }),
                ),
              tr("oc.reminded", { count: unpaid.length + (needs.more.unpaid_rent ?? 0) }),
            )
          }
        />
      )}
      {msg && (
        <Txt size="small" tone="secondary">
          {msg}
        </Txt>
      )}
    </View>
  );
}
