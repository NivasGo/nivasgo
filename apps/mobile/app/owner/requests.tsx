import {
  ownerBookingRequest,
  ownerCompleteVisit,
  ownerConfirmVisit,
  ownerVisitNoShow,
  ownerDeclineBooking,
  ownerDeclineVisit,
  ownerMarkBookingPaid,
  ownerRequests,
  type OwnerRequest,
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
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AcceptButton, bedName } from "@/AcceptSheet";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { useSession } from "@/session";
import { color, makeStyles, tokens, TEXT_SCALING, useMetrics, useType } from "@/theme";
import { Button, Chip, StateView, Txt, styles as ui } from "@/ui";

const when = (locale: Locale, iso: string) =>
  `${formatDate(locale, new Date(iso))}, ${formatTime(new Date(iso))}`;
const DECLINE = ["decline.bed_taken", "decline.dates", "decline.visit_first"] as const;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** Owner inbox on the phone (docs/design/screens/ownerapp/Requests.dc.html). */
export default function OwnerRequests() {
  const { locale, tr } = useLocale();
  const { user, withAuth } = useSession();
  const [items, setItems] = useState<OwnerRequest[] | null>(null);
  const [holdHours, setHoldHours] = useState(24);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [reasons, setReasons] = useState<Record<string, string>>({});
  const [refs, setRefs] = useState<Record<string, string>>({});
  const isOwner = !!user?.grants.some((g) => g.role === "owner");
  const { refreshWaiting } = useOwner();
  const s = useS();
  const m = useMetrics();
  const type = useType();
  // Accept / Decline in the owner's WhatsApp or email (src/links.ts): that request first, with the Accept sheet
  // open or its decline reasons in view. Nothing is accepted or declined until the owner confirms.
  const params = useLocalSearchParams<{ booking?: string; reply?: string }>();
  const focusId = params.booking && UUID.test(params.booking) ? params.booking : undefined;
  const [reply, setReply] = useState<"accept" | "decline" | undefined>(
    params.reply === "accept" || params.reply === "decline" ? params.reply : undefined,
  );
  const [focus, setFocus] = useState<OwnerRequest | null>(null);

  const load = useCallback(() => {
    refreshWaiting(); // the Residents tab's badge follows what is answered here
    if (focusId) {
      withAuth((client) => ownerBookingRequest({ client, path: { booking_id: focusId } })).then(
        (r) => {
          if (r?.data) setFocus(r.data);
          else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
        },
      );
    }
    withAuth((client) => ownerRequests({ client, query: { state: "open", limit: 50 } })).then(
      (r) => {
        if (r?.data) {
          setItems(r.data.items);
          setHoldHours(r.data.hold_hours);
          setError(null);
        } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
      },
    );
  }, [withAuth, refreshWaiting, focusId]);
  // Once only: after Undo the sheet must not open again by itself.
  const replyFor = (item: OwnerRequest) =>
    focus && item.id === focus.id && item.status === "requested" ? reply : undefined;
  const list =
    items && focus
      ? [focus, ...items.filter((i) => !(i.kind === "booking" && i.id === focus.id))]
      : items;
  useFocusEffect(load);

  const act = async (fn: () => Promise<{ data?: unknown; error?: unknown } | null>) => {
    setBusy(true);
    const r = await fn();
    setBusy(false);
    if (!r?.data) setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    load();
  };

  const render = ({ item }: { item: OwnerRequest }) => {
    const reason = reasons[item.id] ?? "";
    const isBooking = item.kind === "booking";
    const waiting = item.status === "requested" || item.status === "new_time_proposed";
    const focused = !!focus && isBooking && item.id === focus.id;
    return (
      <View
        style={[ui.card, s.card, focused && s.focused]}
        testID={focused ? "request-focus" : undefined}
      >
        <Txt weight="bold" size="body">
          {item.tenant_first_name} · {tr(`request.kind.${item.kind}` as MessageKey)}
        </Txt>
        <Txt size="small" tone="muted">
          {item.property_name}
          {item.occupation ? ` · ${item.occupation}` : ""}
          {` · ${item.ref}`}
        </Txt>
        <Txt size="small">
          {isBooking
            ? `${item.sharing === 1 ? tr("sharing.single") : tr("sharing.n", { n: item.sharing ?? 0 })} · ${formatPaise(item.rent_paise ?? 0)} · ${tr("moveIn")} ${item.move_in_date ? formatDayMonth(locale, item.move_in_date) : ""}`
            : `${item.slot_at ? when(locale, item.slot_at) : ""} · ${tr(item.mode === "video" ? "visit.video" : "visit.inPerson")}`}
        </Txt>
        {item.note && <Txt size="small">“{item.note}”</Txt>}
        {item.bed && (
          <Txt size="small" weight="semibold" testID="request-held-bed">
            {tr("bed.held")}: {bedName(item.bed)}
          </Txt>
        )}
        <Txt size="small" tone="muted">
          {item.tenant_phone
            ? tr("owner.tenantPhone", { phone: item.tenant_phone })
            : tr("owner.phoneAfter")}
        </Txt>
        {waiting && (
          <>
            <Txt size="label" weight="semibold">
              {tr("owner.declineWhy")}
            </Txt>
            <View style={s.row}>
              {DECLINE.map((k) => (
                <Chip
                  key={k}
                  label={tr(k)}
                  selected={reason === tr(k)}
                  onPress={() => setReasons({ ...reasons, [item.id]: tr(k) })}
                />
              ))}
            </View>
          </>
        )}
        {item.status === "accepted" && isOwner && (
          <TextInput
            {...TEXT_SCALING}
            value={refs[item.id] ?? ""}
            onChangeText={(v) => setRefs({ ...refs, [item.id]: v })}
            placeholder={tr("owner.paidRef")}
            placeholderTextColor={color["ink-muted"]}
            style={[type(locale, "regular", "body"), s.input]}
            maxLength={80}
          />
        )}
        <View style={s.row}>
          {waiting && (
            <Button
              kind="secondary"
              label={tr("owner.decline")}
              disabled={busy || reason.length < 3}
              onPress={() =>
                act(() =>
                  withAuth((client) =>
                    isBooking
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
          )}
          {isBooking && item.status === "requested" && (
            <AcceptButton
              disabled={busy}
              holdHours={holdHours}
              openOnMount={replyFor(item) === "accept"}
              onChanged={() => {
                setReply(undefined);
                load();
              }}
              request={{
                id: item.id,
                firstName: item.tenant_first_name,
                occupation: item.occupation,
                sharing: item.sharing,
                ac: item.ac,
                attachedBath: item.attached_bath,
                rentPaise: item.rent_paise,
                moveInDate: item.move_in_date,
                bookingAmountPaise: item.booking_amount_paise,
              }}
            />
          )}
          {!isBooking && item.status === "requested" && (
            <Button
              label={tr("owner.confirmVisit")}
              disabled={busy}
              onPress={() =>
                act(() =>
                  withAuth((client) => ownerConfirmVisit({ client, path: { visit_id: item.id } })),
                )
              }
            />
          )}
          {item.visit_check && (
            <>
              <Txt weight="semibold" style={{ flexBasis: "100%" }}>
                {tr("visit.didHappen")}
              </Txt>
              <Button
                label={tr("visit.happened.yes")}
                disabled={busy}
                testID="visit-happened-yes"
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
                testID="visit-happened-no"
                onPress={() =>
                  act(() =>
                    withAuth((client) => ownerVisitNoShow({ client, path: { visit_id: item.id } })),
                  )
                }
              />
            </>
          )}
          {isBooking && item.status === "confirmed" && item.bed_id && (
            <Button
              label={tr("oc.action.moveIn")}
              testID="request-move-in"
              onPress={() =>
                router.push({ pathname: "/owner/move-in", params: { bookingId: item.id } })
              }
            />
          )}
          {item.status === "accepted" && isOwner && (
            <Button
              label={tr("owner.markPaid")}
              disabled={busy || (refs[item.id] ?? "").trim().length < 3}
              onPress={() =>
                act(() =>
                  withAuth((client) =>
                    ownerMarkBookingPaid({
                      client,
                      path: { booking_id: item.id },
                      body: { reference: refs[item.id] ?? "" },
                    }),
                  ),
                )
              }
            />
          )}
        </View>
      </View>
    );
  };

  return (
    <SafeAreaView style={s.screen} edges={["top", "bottom"]}>
      <View style={s.head}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("nav.account")}
          onPress={() => router.back()}
          style={s.back}
        >
          <Txt size="h3">‹</Txt>
        </Pressable>
        <Txt weight="bold" size="h3" accessibilityRole="header">
          {tr("owner.requestsTitle")}
        </Txt>
      </View>
      {error && !items ? (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      ) : !items ? (
        <StateView state="loading" />
      ) : (
        <FlatList
          data={list ?? undefined}
          keyExtractor={(i) => `${i.kind}-${i.id}`}
          renderItem={render}
          contentContainerStyle={s.pad}
          ItemSeparatorComponent={() => <View style={{ height: m.md }} />}
          ListEmptyComponent={<StateView state="empty" message={tr("owner.noRequests")} />}
          ListHeaderComponent={
            error ? <Txt tone="danger">{errorMessage(locale, error)}</Txt> : undefined
          }
        />
      )}
    </SafeAreaView>
  );
}

const useS = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.xs,
    padding: m.sm,
    backgroundColor: color.surface,
  },
  back: {
    width: m.tx(tokens.touchTarget),
    height: m.tx(tokens.touchTarget),
    alignItems: "center",
    justifyContent: "center",
  },
  pad: { paddingHorizontal: m.edge, paddingVertical: m.lg, gap: m.md },
  card: { padding: m.sp(14), gap: m.sp(6) },
  focused: { borderWidth: 2, borderColor: color.ink },
  row: { flexDirection: "row", gap: m.sm, flexWrap: "wrap" },
  input: {
    minHeight: m.tx(48),
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
    paddingHorizontal: m.md,
    color: color.ink,
  },
}));
