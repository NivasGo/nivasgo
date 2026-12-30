import {
  acceptVisitTime,
  cancelBooking,
  cancelVisit,
  myBookings,
  myDisputes,
  myUpiPayments,
  myVisits,
  payOptions,
  problemCode,
  type Dispute,
  type PayOptions,
  type TenantBooking,
  type TenantCancelIn,
  type TenantVisit,
  type UpiPayment,
} from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  type Locale,
  formatDayMonth,
  formatPaise,
  formatTime,
  type MessageKey,
} from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Linking, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { useLocale } from "@/locale";
import { payBooking } from "@/pay";
import { useSession } from "@/session";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Button, StateView, Txt, styles as ui } from "@/ui";
import { CancelSheet, cancelReasonText } from "@/CancelSheet";
import { UpiStateCard, reasonKey, upiStateOf, type UpiState } from "@/upi";

type Item = ({ kind: "visit" } & TenantVisit) | ({ kind: "booking" } & TenantBooking);
const OPEN = ["requested", "confirmed", "new_time_proposed", "accepted"];
/** UPI order states whose card has its own Pay / Pay again / Start again: the booking's top button stays hidden. */
const CARD_PAYS: UpiState[] = ["pay", "not_received", "expired"];
const when = (locale: Locale, iso: string) =>
  `${formatDate(locale, new Date(iso))}, ${formatTime(new Date(iso))}`;

const STATUS: Record<string, MessageKey> = {
  "visit:requested": "visit.requested",
  "visit:confirmed": "visit.confirmed",
  "visit:new_time_proposed": "visit.newTimeProposed",
  "visit:completed": "visit.completed",
  "visit:declined": "visit.declined",
  "visit:expired": "visit.expired",
  "visit:cancelled": "status.cancelled",
  "booking:requested": "booking.requested",
  "booking:accepted": "paymentDue",
  "booking:confirmed": "booking.confirmed",
  "booking:moved_in": "booking.movedIn",
  "booking:moved_out": "booking.movedOut",
  "booking:declined": "booking.declined",
  "booking:expired": "booking.expired",
  "booking:cancelled": "status.cancelled",
};

// Bookings & visits (docs/design/screens/tenant/MyRequests.dc.html).
export default function Bookings() {
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const { user, withAuth } = useSession();
  const [items, setItems] = useState<Item[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [orders, setOrders] = useState<UpiPayment[]>([]);
  const [disputes, setDisputes] = useState<Dispute[]>([]);
  const [opts, setOpts] = useState<Record<string, PayOptions>>({});

  const load = useCallback(() => {
    if (!user) return;
    Promise.all([
      withAuth((client) => myVisits({ client, query: { limit: 50 } })),
      withAuth((client) => myBookings({ client, query: { limit: 50 } })),
      withAuth((client) => myUpiPayments({ client })),
      withAuth((client) => myDisputes({ client })),
    ]).then(async ([v, b, u, d]) => {
      if (!v?.data || !b?.data) {
        // The API's own code (e.g. forbidden, not_found) so the message says what happened.
        setError(problemCode((v?.data ? b : v)?.error));
        return;
      }
      setError(null);
      setOrders(u?.data?.items ?? []);
      setDisputes(d?.data ?? []);
      // Which ways to pay each accepted booking offers now (Pay by UPI, Pay online) and why one is left out.
      const found: Record<string, PayOptions> = {};
      await Promise.all(
        b.data.items
          .filter((x) => x.status === "accepted")
          .map(async (x) => {
            const o = await withAuth((client) =>
              payOptions({
                client,
                query: { purpose: "booking_amount", booking_id: x.id },
              }),
            );
            if (o?.data) found[x.id] = o.data;
          }),
      );
      setOpts(found);
      setItems(
        [
          ...v.data.items.map((x) => ({ kind: "visit" as const, ...x })),
          ...b.data.items.map((x) => ({ kind: "booking" as const, ...x })),
        ].sort((a, c) => c.created_at.localeCompare(a.created_at)),
      );
    });
  }, [user, withAuth]);
  useFocusEffect(load);

  const act = async (fn: () => Promise<{ data?: unknown; error?: unknown } | null>) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r?.data) setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    load();
  };
  // The item whose Cancel sheet is open (the tenant picks the reason there; nothing is sent for them).
  const [cancelling, setCancelling] = useState<Item | null>(null);
  const cancel = async (item: Item, body: TenantCancelIn) => {
    await act(() =>
      item.kind === "visit"
        ? withAuth((client) => cancelVisit({ client, path: { visit_id: item.id }, body }))
        : withAuth((client) => cancelBooking({ client, path: { booking_id: item.id }, body })),
    );
    setCancelling(null);
  };
  const cancelLabel = (item: Item) =>
    tr(
      item.kind === "booking" && item.status !== "requested"
        ? "request.cancelBooking"
        : "request.cancel",
    );

  const render = ({ item }: { item: Item }) => {
    const status = tr(STATUS[`${item.kind}:${item.status}`] ?? "visit.requested");
    const line =
      item.kind === "visit"
        ? item.status === "new_time_proposed" && item.proposed_slot_at
          ? tr("visit.ownerSuggests", { when: when(locale, item.proposed_slot_at) })
          : tr("visit.when", {
              when: when(locale, item.slot_at),
              mode: tr(item.mode === "video" ? "visit.video" : "visit.inPerson"),
            })
        : `${item.bed ? `${item.bed.room_label} ${item.bed.bed_label} · ` : ""}${tr("moveIn")} ${formatDayMonth(locale, item.move_in_date)}`;
    const reason = item.decline_reason ?? cancelReasonText(tr, item);
    const payOpts = item.kind === "booking" ? opts[item.id] : undefined;
    const upiOffered = !!payOpts?.upi.offered;
    // The newest Pay by UPI order of this booking's booking amount (the list is newest first).
    const order =
      item.kind === "booking"
        ? orders.find((o) => o.purpose === "booking_amount" && o.booking_ref === item.ref)
        : undefined;
    return (
      <View style={[ui.card, s.card]}>
        <View style={s.row}>
          <Txt size="label" weight="bold" tone="muted">
            {tr(`request.kind.${item.kind}` as MessageKey).toUpperCase()}
          </Txt>
          <Txt size="label" weight="bold" tone={OPEN.includes(item.status) ? "primary" : "muted"}>
            {status.toUpperCase()}
          </Txt>
        </View>
        <Txt weight="semibold" size="body">
          {item.listing.name}
        </Txt>
        <Txt size="small" tone="muted">
          {line}
        </Txt>
        <Txt size="small" tone="muted">
          {tr("ref.label", { ref: item.ref })}
        </Txt>
        {item.kind === "booking" && (
          <Txt size="small" tone="muted" testID="payee-owner">
            {tr("payee.owner", { name: item.listing.payee_name })}
          </Txt>
        )}
        {item.kind === "visit" && item.status === "completed" && (
          <Txt size="small">{tr("visit.reason.completed")}</Txt>
        )}
        {item.status === "expired" && (
          <Txt size="small">
            {item.kind === "visit" && item.events.some((e) => e.status === "confirmed")
              ? tr("visit.reason.noShow")
              : tr("request.expired")}
          </Txt>
        )}
        {reason && <Txt size="small">{reason}</Txt>}
        {item.kind === "booking" && item.status === "accepted" && item.hold_expires_at && (
          <View style={s.warn}>
            <Txt weight="semibold" tone="warn">
              {tr("step.pay", { amount: formatPaise(item.booking_amount_paise) })} ·{" "}
              {tr("step.payBy", { when: when(locale, item.hold_expires_at) })}
            </Txt>
            {!upiOffered && (
              <Txt size="small" tone="warn">
                {tr("bookings.payOwner", { amount: formatPaise(item.booking_amount_paise) })}
              </Txt>
            )}
            {order && upiStateOf(order) === "waiting" ? null : upiOffered ? (
              // Said paid by UPI: no second way to pay while the owner checks. An open order's card has its own Pay.
              !order || !CARD_PAYS.includes(upiStateOf(order)) ? (
                <Button
                  label={tr("upay.payButton", { amount: formatPaise(item.booking_amount_paise) })}
                  disabled={busy}
                  testID="pay-booking"
                  onPress={() => router.push(`/payment/choose?booking=${item.ref}`)}
                />
              ) : null
            ) : (
              <>
                <Button
                  label={tr("pay.button", { amount: formatPaise(item.booking_amount_paise) })}
                  disabled={busy}
                  onPress={async () => {
                    setBusy(true);
                    const code = await payBooking(withAuth, item.id);
                    setBusy(false);
                    if (code) setError(code);
                  }}
                />
                {payOpts && reasonKey(payOpts.upi.reason) && (
                  <Txt size="small" tone="warn">
                    {tr("upay.notOffered", {
                      method: tr("upay.upi"),
                      reason: tr(reasonKey(payOpts.upi.reason)!),
                    })}
                  </Txt>
                )}
              </>
            )}
          </View>
        )}
        {order && (
          <UpiStateCard
            order={order}
            disputes={disputes}
            onOpen={() => router.push(`/payment/upi/${order.ref}`)}
            onReport={() => router.push(`/payment/upi/${order.ref}?report=1`)}
          />
        )}
        {item.kind === "booking" && item.status !== "requested" && (
          <Button
            kind="secondary"
            label={tr("dispute.report")}
            onPress={() => router.push(`/report/${item.id}`)}
          />
        )}
        {item.contact && (
          <View style={{ gap: m.sp(6) }}>
            <Txt size="small">{item.contact.address}</Txt>
            <View style={s.row}>
              <Button
                kind="secondary"
                label={tr("contact.directions")}
                onPress={() =>
                  Linking.openURL(
                    `https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.contact!.address)}`,
                  )
                }
              />
              <Button
                kind="secondary"
                label={tr("contact.call")}
                onPress={() => Linking.openURL(`tel:${item.contact!.phone}`)}
              />
            </View>
          </View>
        )}
        {item.kind === "visit" && item.status === "new_time_proposed" && (
          <View style={s.row}>
            <Button
              label={tr("visit.acceptTime")}
              disabled={busy}
              onPress={() =>
                act(() =>
                  withAuth((client) => acceptVisitTime({ client, path: { visit_id: item.id } })),
                )
              }
            />
            <Button
              kind="secondary"
              label={tr("visit.pickAnother")}
              onPress={() => router.push(`/request/${item.listing.slug}?type=visit`)}
            />
          </View>
        )}
        {OPEN.includes(item.status) && (
          <Button
            kind="secondary"
            label={cancelLabel(item)}
            disabled={busy}
            testID="cancel-open"
            onPress={() => setCancelling(item)}
          />
        )}
      </View>
    );
  };

  return (
    <SafeAreaView style={s.screen} edges={["left", "right"]}>
      <View style={s.head}>
        <Txt weight="bold" size="h3" accessibilityRole="header">
          {tr("bookingsAndVisits")}
        </Txt>
      </View>
      {!user ? (
        <View style={s.pad}>
          <Txt>{tr("request.loginTitle")}</Txt>
          <Button label={tr("login")} onPress={() => router.push("/login")} />
        </View>
      ) : error && !items ? (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      ) : !items ? (
        <StateView state="loading" />
      ) : (
        <FlatList
          data={items}
          keyExtractor={(i) => `${i.kind}-${i.id}`}
          renderItem={render}
          contentContainerStyle={s.pad}
          ItemSeparatorComponent={() => <View style={{ height: m.md }} />}
          ListEmptyComponent={<StateView state="empty" message={tr("bookings.empty")} />}
          ListHeaderComponent={
            error ? <Txt tone="danger">{errorMessage(locale, error)}</Txt> : undefined
          }
        />
      )}
      {cancelling && (
        <CancelSheet
          open
          onClose={() => setCancelling(null)}
          label={cancelLabel(cancelling)}
          booking={cancelling.kind === "booking"}
          busy={busy}
          money={
            cancelling.kind === "booking" && cancelling.if_cancelled
              ? {
                  outcome: cancelling.if_cancelled,
                  amountPaise: cancelling.booking_amount_paise,
                  property: cancelling.listing.name,
                  bed: cancelling.bed
                    ? tr("owner.bedOption", {
                        room: cancelling.bed.room_label,
                        bed: cancelling.bed.bed_label,
                      })
                    : null,
                }
              : undefined
          }
          onCancel={(why) => void cancel(cancelling, why)}
        />
      )}
    </SafeAreaView>
  );
}

const useS = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  head: {
    paddingHorizontal: m.edge,
    paddingVertical: m.lg,
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  pad: { paddingHorizontal: m.edge, paddingVertical: m.lg, gap: m.md },
  card: { padding: m.sp(14), gap: m.sp(6) },
  row: { flexDirection: "row", gap: m.sm, flexWrap: "wrap" },
  warn: {
    backgroundColor: color["warn-bg"],
    borderRadius: tokens.radius.control,
    padding: m.sp(10),
    gap: m.xs,
  },
}));
