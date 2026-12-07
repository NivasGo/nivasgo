import {
  ownerConfirmVisit,
  ownerDeclineBooking,
  ownerDeclineVisit,
  ownerMarkBookingPaid,
  ownerRequests,
  type OwnerRequest,
} from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  formatDayMonth,
  formatPaise,
  formatTime,
  type MessageKey,
} from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, Pressable, StyleSheet, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { AcceptButton, bedName } from "@/AcceptSheet";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { useSession } from "@/session";
import { color, font, tokens, TEXT_SCALING } from "@/theme";
import { Button, Chip, StateView, Txt, styles as ui } from "@/ui";

const when = (iso: string) => `${formatDate(new Date(iso))}, ${formatTime(new Date(iso))}`;
const DECLINE = ["decline.bed_taken", "decline.dates", "decline.visit_first"] as const;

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

  const load = useCallback(() => {
    refreshWaiting(); // the Residents tab's badge follows what is answered here
    withAuth((client) => ownerRequests({ client, query: { state: "open", limit: 50 } })).then(
      (r) => {
        if (r?.data) {
          setItems(r.data.items);
          setHoldHours(r.data.hold_hours);
          setError(null);
        } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
      },
    );
  }, [withAuth, refreshWaiting]);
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
    return (
      <View style={[ui.card, s.card]}>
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
            ? `${item.sharing === 1 ? tr("sharing.single") : tr("sharing.n", { n: item.sharing ?? 0 })} · ${formatPaise(item.rent_paise ?? 0)} · ${tr("moveIn")} ${item.move_in_date ? formatDayMonth(item.move_in_date) : ""}`
            : `${item.slot_at ? when(item.slot_at) : ""} · ${tr(item.mode === "video" ? "visit.video" : "visit.inPerson")}`}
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
            style={[font(locale, "regular", "body"), s.input]}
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
              onChanged={load}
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
          data={items}
          keyExtractor={(i) => `${i.kind}-${i.id}`}
          renderItem={render}
          contentContainerStyle={s.pad}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          ListEmptyComponent={<StateView state="empty" message={tr("owner.noRequests")} />}
          ListHeaderComponent={
            error ? <Txt tone="danger">{errorMessage(locale, error)}</Txt> : undefined
          }
        />
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  head: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    padding: 8,
    backgroundColor: color.surface,
  },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  pad: { padding: 16, gap: 12 },
  card: { padding: 14, gap: 6 },
  row: { flexDirection: "row", gap: 8, flexWrap: "wrap" },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
    paddingHorizontal: 12,
    color: color.ink,
  },
});
