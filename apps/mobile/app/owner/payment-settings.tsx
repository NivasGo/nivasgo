import {
  addUpiId,
  confirmOnlineAccountChange,
  emailOnlineAccountChangeLink,
  endPropertyUpiId,
  getPaymentSettings,
  problemCode,
  setBookingHoldHours,
  setRentDay,
  setPaymentType,
  type Client,
  type PaymentSettings,
  type UpiIdOut,
} from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  formatDayMonth,
  formatPaise,
  ruleReason,
  type MessageKey,
} from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Linking, Pressable, View } from "react-native";
import { useReauth } from "@/ConfirmItsYou";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { color, tokens, useMetrics } from "@/theme";
import { Button, Chip, StateView, Txt } from "@/ui";

type Purpose = "booking_amount" | "rent" | "deposit";
type Adding = { propertyId: string | null; choose?: boolean };
const HOLD_STEP = 6;

/**
 * Payment settings (design screens 6 and 7), owners only: the UPI ID (add or change after "Confirm it's you";
 * "Waiting for NivasGo to check", a refused check with its reason), how people can pay for each payment type (at least
 * one stays on) and how long an accepted booking holds its bed. The UPI ID is shown here and nowhere else.
 */
export default function OwnerPaymentSettings() {
  const { locale, tr } = useLocale();
  const { withAuth, mobileLogin } = useSession();
  const { role, properties } = useOwner();
  const reauth = useReauth();
  const s = useScreenStyles();
  const m = useMetrics();
  const [data, setData] = useState<PaymentSettings | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [adding, setAdding] = useState<Adding | null>(null);
  const [upiId, setUpiId] = useState("");
  const [upiName, setUpiName] = useState("");
  const [property, setProperty] = useState<string | null>(null);
  const [sent, setSent] = useState(false);
  const [formError, setFormError] = useState<string | null>(null);

  const load = useCallback(() => {
    void withAuth((client) => getPaymentSettings({ client })).then((r) => {
      if (r?.data) {
        setData(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [withAuth]);
  useFocusEffect(load);

  const save = async (
    call: (client: Client) => Promise<{ data?: PaymentSettings; error?: unknown }>,
  ) => {
    setBusy(true);
    const r = await reauth.run(call);
    setBusy(false);
    if (!r) return false; // closed "Confirm it's you"
    if (r.data) {
      setData(r.data);
      setMsg(tr("uo.ps.saved"));
      return true;
    }
    setMsg(errorMessage(locale, problemCode(r.error) || "network_error"));
    return false;
  };

  const submit = async () => {
    if (!adding) return;
    setBusy(true);
    setFormError(null);
    const target = adding.choose ? property : adding.propertyId;
    const r = await reauth.run((client) =>
      addUpiId({
        client,
        body: { property_id: target, upi_id: upiId.trim(), upi_name: upiName.trim() },
      }),
    );
    setBusy(false);
    if (!r) return; // closed "Confirm it's you"
    if (r.error) return setFormError(errorMessage(locale, problemCode(r.error)));
    if (r.data) setData(r.data);
    setSent(true);
  };

  const open = (a: Adding) => {
    setAdding(a);
    setSent(false);
    setUpiId("");
    setUpiName("");
    setFormError(null);
    setProperty(a.propertyId ?? properties?.[0]?.id ?? null);
  };

  if (role !== "owner") {
    return (
      <Screen title={tr("uo.ps.title")}>
        <StateView state="empty" message={tr("error.forbidden")} />
      </Screen>
    );
  }

  const scopes: (string | null)[] = data
    ? [null, ...new Set(data.upi_ids.flatMap((u) => (u.property_id ? [u.property_id] : [])))]
    : [];
  const rows = (scope: string | null): UpiIdOut[] =>
    (data?.upi_ids ?? []).filter((u) => (u.property_id ?? null) === scope);
  const hasActive = (scope: string | null) =>
    (data?.upi_ids ?? []).some(
      (u) => u.status === "active" && (!u.property_id || u.property_id === scope),
    );
  const hours = (d: PaymentSettings) => {
    const set = new Set<number>([d.booking_hold_hours, d.hold_hours_max]);
    for (let h = d.hold_hours_min; h <= d.hold_hours_max; h += HOLD_STEP) set.add(h);
    return [...set].sort((a, b) => a - b);
  };
  const propertyName = (id: string | null) => properties?.find((p) => p.id === id)?.name ?? "";

  return (
    <Screen title={tr("uo.ps.title")} onRefresh={load}>
      {error && !data && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!data && !error && <StateView state="loading" />}
      {msg && <Note>{msg}</Note>}
      {data && (
        <>
          <View style={s.panel} testID="ps-upi">
            <Txt weight="bold" size="h3" accessibilityRole="header">
              {tr("uo.ps.upiCard")}
            </Txt>
            {scopes.map((scope) => {
              const all = rows(scope);
              const active = all.find((u) => u.status === "active");
              const latest = all
                .filter((u) => u.status !== "active")
                .sort((a, b) => b.created_at.localeCompare(a.created_at))[0];
              return (
                <View key={scope ?? "all"} style={{ gap: m.sp(6) }}>
                  {scope ? <Txt weight="bold">{propertyName(scope)}</Txt> : null}
                  {active ? (
                    <View>
                      <Txt weight="semibold">{active.upi_id}</Txt>
                      <Txt tone="muted">{active.upi_name}</Txt>
                      <Txt size="small" tone="muted">
                        {active.checked_at
                          ? `${tr("uo.ps.checkedOn", { date: formatDate(locale, new Date(active.checked_at)) })} · `
                          : ""}
                        {scope
                          ? tr("uo.ps.forProperty", { property: propertyName(scope) })
                          : tr("uo.ps.forAll")}
                      </Txt>
                    </View>
                  ) : (
                    !latest && <Txt tone="muted">{tr("uo.ps.none")}</Txt>
                  )}
                  {latest?.status === "waiting_check" && (
                    <Note tone="warn">
                      {[
                        tr("uo.ps.waiting"),
                        tr("uo.ps.waitingFor", { id: latest.upi_id, name: latest.upi_name }),
                        tr(active || hasActive(scope) ? "uo.ps.waitingKeep" : "uo.ps.waitingNone"),
                      ].join("\n")}
                    </Note>
                  )}
                  {latest?.status === "check_failed" && (
                    <Note tone="danger">
                      {[
                        tr("uo.ps.failed"),
                        latest.upi_id,
                        latest.check_note
                          ? tr("uo.ps.failedReason", { reason: latest.check_note })
                          : "",
                      ]
                        .filter(Boolean)
                        .join("\n")}
                    </Note>
                  )}
                  <View style={s.rowWrap}>
                    <Button
                      kind="secondary"
                      testID={scope ? undefined : "ps-change-upi"}
                      label={tr(active || latest ? "uo.ps.change" : "uo.ps.add")}
                      onPress={() => open({ propertyId: scope })}
                    />
                    {scope && (
                      <Button
                        kind="secondary"
                        label={tr("uo.ps.endOverride")}
                        disabled={busy}
                        onPress={() =>
                          void save((client) =>
                            endPropertyUpiId({ client, body: { property_id: scope } }),
                          )
                        }
                      />
                    )}
                  </View>
                </View>
              );
            })}
            {(properties?.length ?? 0) > 0 && (
              <Button
                kind="secondary"
                label={tr("uo.ps.addOverride")}
                onPress={() => open({ propertyId: null, choose: true })}
              />
            )}
            {adding && (
              <View style={{ gap: m.sp(10) }} testID="add-upi-form">
                <Txt weight="bold" accessibilityRole="header">
                  {tr("uo.add.title")}
                </Txt>
                <Txt size="small" tone="muted">
                  {tr("uo.add.step", { n: sent ? 3 : 1 })}
                </Txt>
                {sent ? (
                  <>
                    <Note tone="warn">
                      {[
                        tr("uo.add.waitTitle"),
                        tr("uo.add.waitText", { name: upiName.trim() }),
                        tr(
                          hasActive(adding.choose ? property : adding.propertyId)
                            ? "uo.ps.waitingKeep"
                            : "uo.ps.waitingNone",
                        ),
                      ].join("\n")}
                    </Note>
                    <Button
                      kind="secondary"
                      label={tr("uo.add.cancel")}
                      onPress={() => setAdding(null)}
                    />
                  </>
                ) : (
                  <>
                    {adding.choose && (
                      <View style={{ gap: m.xs }}>
                        <Txt size="small" weight="medium" tone="secondary">
                          {tr("uo.add.for")}
                        </Txt>
                        <View style={s.rowWrap}>
                          {(properties ?? []).map((p) => (
                            <Chip
                              key={p.id}
                              label={p.name}
                              selected={property === p.id}
                              onPress={() => setProperty(p.id)}
                            />
                          ))}
                        </View>
                      </View>
                    )}
                    <Field
                      testID="add-upi-id"
                      label={tr("uo.add.id")}
                      value={upiId}
                      onChange={setUpiId}
                      placeholder="name@bank"
                      maxLength={320}
                    />
                    <Field
                      testID="add-upi-name"
                      label={tr("uo.add.name")}
                      help={tr("uo.add.nameHelp")}
                      value={upiName}
                      onChange={setUpiName}
                      maxLength={100}
                    />
                    <Txt size="small" tone="muted">
                      {tr("uo.add.next")}
                    </Txt>
                    {formError && <Note tone="danger">{formError}</Note>}
                    <View style={s.rowWrap}>
                      <Button
                        testID="add-upi-continue"
                        label={tr("uo.add.continue")}
                        disabled={busy || !upiId.includes("@") || upiName.trim().length < 2}
                        onPress={() => void submit()}
                      />
                      <Button
                        kind="secondary"
                        label={tr("uo.add.cancel")}
                        onPress={() => setAdding(null)}
                      />
                    </View>
                  </>
                )}
              </View>
            )}
          </View>

          <View style={s.panel}>
            <Txt weight="bold" size="h3" accessibilityRole="header">
              {tr("uo.ps.onlineCard")}
            </Txt>
            <Txt weight="semibold">
              {data.online.available
                ? `${tr("uo.ps.linked")} · ${tr(
                    data.online.provider === "razorpay" || data.online.provider === "cashfree"
                      ? `uo.gateway.${data.online.provider}`
                      : "uo.gateway.other",
                  )}`
                : tr("uo.ps.notLinked")}
            </Txt>
            {data.online_change && (
              <View
                style={[s.note, { backgroundColor: color["warn-bg"], gap: m.sm }]}
                testID="ps-online-change"
              >
                <Txt weight="bold" tone="warn">
                  {tr("uo.ps.change.title")}
                </Txt>
                <Txt tone="warn">
                  {tr("uo.ps.change.text", {
                    bank: data.online_change.bank_last4
                      ? `•• ${data.online_change.bank_last4}`
                      : "—",
                    date: formatDayMonth(locale, data.online_change.requested_at.slice(0, 10)),
                  })}
                </Txt>
                <Txt tone="warn">{tr("uo.ps.change.notYou")}</Txt>
                {mobileLogin ? (
                  <Button
                    testID="ps-confirm-change"
                    label={tr("uo.ps.change.confirm")}
                    disabled={busy}
                    onPress={() => {
                      const id = data.online_change?.id;
                      if (id)
                        void save((client) =>
                          confirmOnlineAccountChange({ client, path: { account_change_id: id } }),
                        ).then((ok) => ok && setMsg(tr("uo.ps.change.done")));
                    }}
                  />
                ) : (
                  // SMS codes off: a confirm link to the owner's verified email; its page confirms (web, signed in).
                  <Button
                    testID="ps-email-change-link"
                    label={tr("uo.ps.change.emailLink")}
                    disabled={busy}
                    onPress={() => {
                      const id = data.online_change?.id;
                      if (!id) return;
                      setBusy(true);
                      void withAuth((client) =>
                        emailOnlineAccountChangeLink({ client, path: { account_change_id: id } }),
                      ).then((r) => {
                        setBusy(false);
                        setMsg(
                          r?.data
                            ? tr("uo.ps.change.linkSent")
                            : errorMessage(locale, problemCode(r?.error) || "network_error"),
                        );
                      });
                    }}
                  />
                )}
                {supportUrl(data.support_phone) && (
                  <Button
                    testID="ps-call-support"
                    kind="secondary"
                    label={tr("uo.ps.change.call")}
                    onPress={() => void Linking.openURL(supportUrl(data.support_phone)!)}
                  />
                )}
              </View>
            )}
          </View>

          <View style={s.panel} testID="ps-types">
            <Txt weight="bold" size="h3" accessibilityRole="header">
              {tr("uo.ps.types")}
            </Txt>
            {data.types.map((ty) => {
              const lastUpi = ty.upi_enabled && !ty.online_enabled;
              const lastOnline = ty.online_enabled && !ty.upi_enabled;
              const note = (m: { offered: boolean; reason: string | null }, on: boolean) =>
                on && !m.offered && m.reason ? tr(`uo.reason.${m.reason}` as MessageKey) : null;
              // NivasGo's own reason replaces the general "stopped by NivasGo" line (design 6).
              const onlineNote =
                ty.online_stops.length > 0 && ty.online.reason === "online_stopped"
                  ? null
                  : note(ty.online, ty.online_enabled);
              return (
                <View key={ty.purpose} style={{ gap: m.sp(6) }}>
                  <Txt weight="semibold">{tr(`uo.purpose.${ty.purpose}` as MessageKey)}</Txt>
                  <Toggle
                    label={tr("uo.ps.byUpi")}
                    on={ty.upi_enabled}
                    disabled={busy || lastUpi}
                    note={note(ty.upi, ty.upi_enabled)}
                    onPress={() =>
                      void save((client) =>
                        setPaymentType({
                          client,
                          body: {
                            purpose: ty.purpose as Purpose,
                            upi_enabled: !ty.upi_enabled,
                            online_enabled: ty.online_enabled,
                          },
                        }),
                      )
                    }
                  />
                  {ty.purpose === "booking_amount" && ty.upi.reason === "upi_new_owner" && (
                    <Txt size="small" tone="muted">
                      {tr("uo.ps.progress", {
                        moveIns: data.booking_upi.move_ins,
                        days: data.booking_upi.days_since_verified ?? 0,
                      })}
                    </Txt>
                  )}
                  <Toggle
                    label={tr("uo.ps.online")}
                    on={ty.online_enabled}
                    paused={ty.online_paused}
                    disabled={busy || lastOnline || ty.online_paused}
                    note={onlineNote}
                    onPress={() =>
                      void save((client) =>
                        setPaymentType({
                          client,
                          body: {
                            purpose: ty.purpose as Purpose,
                            upi_enabled: ty.upi_enabled,
                            online_enabled: !ty.online_enabled,
                          },
                        }),
                      )
                    }
                  />
                  {ty.online_stops.map((st) => (
                    <Txt key={`${st.city_name}-${st.reason}`} size="small" tone="warn">
                      {st.city_name
                        ? tr("uo.ps.stoppedIn", {
                            city: (locale === "te" ? st.city_name_te : st.city_name) ?? "",
                            reason: ruleReason(locale, st.reason_code, st.reason),
                          })
                        : tr("uo.ps.stopped", {
                            reason: ruleReason(locale, st.reason_code, st.reason),
                          })}
                    </Txt>
                  ))}
                  {(lastUpi || lastOnline) && (
                    <Txt size="small" tone="muted">
                      {tr("uo.ps.lastOn")}
                    </Txt>
                  )}
                </View>
              );
            })}
            <Txt size="small" tone="muted">
              {tr("uo.ps.fee")}{" "}
              {tr("uo.ps.feeExample", {
                fee: formatPaise(data.online_fee.fee_paise),
                amount: formatPaise(data.online_fee.amount_paise),
              })}
            </Txt>
          </View>

          <View style={s.panel}>
            <Txt weight="bold" size="h3" accessibilityRole="header">
              {tr("uo.ps.holdTitle")}
            </Txt>
            <View style={s.rowWrap}>
              {hours(data).map((h) => (
                <Chip
                  key={h}
                  label={tr("uo.ps.hours", { n: h })}
                  selected={data.booking_hold_hours === h}
                  onPress={() =>
                    void save((client) => setBookingHoldHours({ client, body: { hours: h } }))
                  }
                />
              ))}
            </View>
            <Txt size="small" tone="muted">
              {tr("uo.ps.holdHelp")}
            </Txt>
          </View>

          <View style={s.panel}>
            <Txt weight="bold" size="h3" accessibilityRole="header">
              {tr("uo.ps.rentDayTitle")}
            </Txt>
            <View style={s.rowWrap}>
              {(["move_in_day", "fixed"] as const).map((mode) => (
                <Chip
                  key={mode}
                  label={tr(mode === "fixed" ? "uo.ps.rentDayFixed" : "uo.ps.rentDayMoveIn")}
                  selected={data.rent_day.mode === mode}
                  onPress={() =>
                    void save((client) =>
                      setRentDay({
                        client,
                        body: {
                          mode,
                          fixed_day: mode === "fixed" ? (data.rent_day.fixed_day ?? 1) : null,
                        },
                      }),
                    )
                  }
                />
              ))}
            </View>
            {data.rent_day.mode === "fixed" && (
              <>
                <Txt>{tr("uo.ps.rentDayDate")}</Txt>
                <View style={s.rowWrap}>
                  {Array.from({ length: 28 }, (_, i) => i + 1).map((d) => (
                    <Chip
                      key={d}
                      label={String(d)}
                      accessibilityLabel={tr("uo.ps.dayOfMonth", { n: d })}
                      selected={data.rent_day.fixed_day === d}
                      onPress={() =>
                        void save((client) =>
                          setRentDay({ client, body: { mode: "fixed", fixed_day: d } }),
                        )
                      }
                    />
                  ))}
                </View>
              </>
            )}
            <Txt size="small" tone="muted">
              {tr("uo.ps.rentDayHelp")}
            </Txt>
          </View>
        </>
      )}
      {reauth.modal}
    </Screen>
  );
}

/** A labelled On / Off switch row (44px+); "On" and "Off" are words as well as colour. */
function Toggle({
  label,
  on,
  paused = false,
  disabled,
  note,
  onPress,
}: {
  label: string;
  on: boolean;
  /** NivasGo stops this at all the owner's places: locked, and says so instead of On/Off. */
  paused?: boolean;
  disabled: boolean;
  note: string | null;
  onPress: () => void;
}) {
  const { tr } = useLocale();
  const m = useMetrics();
  return (
    <View>
      <Pressable
        accessibilityRole="switch"
        accessibilityState={{ checked: paused ? false : on, disabled }}
        disabled={disabled}
        onPress={onPress}
        style={{
          minHeight: tokens.touchTarget,
          flexDirection: "row",
          alignItems: "center",
          justifyContent: "space-between",
          gap: m.md,
          opacity: disabled && !paused ? 0.6 : 1, // paused stays full strength (contrast)
        }}
      >
        <Txt>{label}</Txt>
        {paused ? (
          <Txt weight="semibold" tone="warn">
            {tr("uo.ps.pausedByNivasGo")}
          </Txt>
        ) : (
          <Txt weight="semibold" tone={on ? "available" : "muted"}>
            {tr(on ? "uo.ps.on" : "uo.ps.off")}
          </Txt>
        )}
      </Pressable>
      {note && (
        <Txt size="small" tone="warn">
          {note}
        </Txt>
      )}
    </View>
  );
}

/** Call NivasGo support: the phone when set, else the web contact page; null hides the button. */
function supportUrl(phone: string | null): string | null {
  if (phone) return `tel:${phone.replace(/[^\d+]/g, "")}`;
  const web = process.env.EXPO_PUBLIC_WEB_URL;
  return web ? `${web.replace(/\/$/, "")}/contact` : null;
}
