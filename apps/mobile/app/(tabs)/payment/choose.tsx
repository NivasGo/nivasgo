import { myBookings, payBookingAmountByUpi, payOptions, problemCode } from "@nivasgo/api-client";
import { errorMessage, formatPaise, type MessageKey } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { Pressable, View } from "react-native";
import { Icon, IconTile } from "@/Icon";
import { useLocale } from "@/locale";
import { payBooking } from "@/pay";
import { Note, Screen } from "@/screen";
import { useSession } from "@/session";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";
import { reasonKey } from "@/upi";

type Opts = Awaited<ReturnType<typeof payOptions>>["data"];

/** Screen 1: the booking amount of an accepted booking, by UPI or online (whichever the owner offers). */
export default function Choose() {
  const { booking: ref } = useLocalSearchParams<{ booking: string }>();
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const { withAuth } = useSession();
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [place, setPlace] = useState("");
  const [payee, setPayee] = useState("");
  const [amount, setAmount] = useState(0);
  const [opts, setOpts] = useState<Opts>();
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const startUpi = async (id: string) => {
    setBusy(true);
    const r = await withAuth((client) =>
      payBookingAmountByUpi({ client, path: { booking_id: id } }),
    );
    setBusy(false);
    if (r?.data) router.navigate(`/payment/upi/${r.data.ref}`);
    else setError(r ? problemCode(r.error) : "network_error");
  };

  useEffect(() => {
    void (async () => {
      const list = await withAuth((client) => myBookings({ client, query: { limit: 50 } }));
      const b = list?.data?.items.find((x) => x.ref === ref);
      if (!b) return setError("booking_not_payable");
      setBookingId(b.id);
      setPlace(b.listing.name);
      setPayee(b.listing.payee_name);
      setAmount(b.booking_amount_paise);
      const o = await withAuth((client) =>
        payOptions({ client, query: { purpose: "booking_amount", booking_id: b.id } }),
      );
      if (!o?.data) return setError(o ? problemCode(o.error) : "network_error");
      setOpts(o.data);
      // Only Pay by UPI is offered: straight in.
      if (o.data.upi.offered && !o.data.online.offered) await startUpi(b.id);
    })();
    // eslint-disable-next-line react-hooks/exhaustive-deps -- once per booking
  }, [ref]);

  const reason = (r: Parameters<typeof reasonKey>[0]) => {
    const k = reasonKey(r);
    return k ? tr(k as MessageKey) : "";
  };

  return (
    <Screen title={tr("upay.title", { amount: formatPaise(amount) })}>
      {error ? (
        <Note tone="danger">{errorMessage(locale, error)}</Note>
      ) : !opts || !bookingId ? (
        <StateView state="loading" />
      ) : (
        <>
          <View style={s.card}>
            <Txt tone="muted">{tr("upay.for")}</Txt>
            <Txt weight="semibold">{tr("upay.for.booking", { place, ref: String(ref) })}</Txt>
            <Txt tone="muted" testID="payee-paying">
              {tr("payee.paying", { payee, property: place })}
            </Txt>
            <Txt tone="muted">{tr("upay.amount")}</Txt>
            <Txt weight="bold" size="h2">
              {formatPaise(amount)}
            </Txt>
            <Txt tone="muted">{tr("upay.adjusted")}</Txt>
          </View>
          {!opts.upi.offered && !opts.online.offered ? (
            <>
              <Note tone="warn">{`${tr("upay.neither.title")}. ${tr("upay.neither.body")}`}</Note>
              <Txt size="small" tone="muted">
                {tr("upay.notOffered", { method: tr("upay.upi"), reason: reason(opts.upi.reason) })}
              </Txt>
              <Txt size="small" tone="muted">
                {tr("upay.notOffered", {
                  method: tr("upay.online"),
                  reason: reason(opts.online.reason),
                })}
              </Txt>
            </>
          ) : (
            <>
              <Txt weight="semibold" size="body">
                {tr("upay.choose")}
              </Txt>
              {opts.upi.offered && (
                <Method
                  icon="mobile"
                  title={tr("upay.upi")}
                  sub={tr("upay.upi.sub")}
                  disabled={busy}
                  onPress={() => void startUpi(bookingId)}
                  testID="choose-upi"
                />
              )}
              {opts.online.offered && (
                <Method
                  icon="card"
                  title={tr("upay.online")}
                  sub={tr("upay.online.sub")}
                  disabled={busy}
                  onPress={() =>
                    void (async () => {
                      setBusy(true);
                      const code = await payBooking(withAuth, bookingId);
                      setBusy(false);
                      if (code) setError(code);
                    })()
                  }
                  testID="choose-online"
                />
              )}
              {!opts.upi.offered && (
                <Txt size="small" tone="muted">
                  {tr("upay.notOffered", {
                    method: tr("upay.upi"),
                    reason: reason(opts.upi.reason),
                  })}
                </Txt>
              )}
              {!opts.online.offered && (
                <Txt size="small" tone="muted">
                  {tr("upay.notOffered", {
                    method: tr("upay.online"),
                    reason: reason(opts.online.reason),
                  })}
                </Txt>
              )}
              <View style={{ flexDirection: "row", alignItems: "center", gap: m.sp(6) }}>
                <Icon name="check" size={m.tx(18)} tint={color.available} />
                <Txt weight="semibold" tone="available">
                  {tr("upay.nofee")}
                </Txt>
              </View>
            </>
          )}
          <Button
            kind="secondary"
            label={tr("bookingsAndVisits")}
            onPress={() => router.navigate("/bookings")}
          />
        </>
      )}
    </Screen>
  );
}

function Method({
  icon,
  title,
  sub,
  onPress,
  disabled,
  testID,
}: {
  icon: "mobile" | "card";
  title: string;
  sub: string;
  onPress: () => void;
  disabled: boolean;
  testID: string;
}) {
  const s = useS();
  const m = useMetrics();
  return (
    <Pressable
      testID={testID}
      accessibilityRole="button"
      accessibilityLabel={`${title}. ${sub}`}
      disabled={disabled}
      onPress={onPress}
      style={({ pressed }) => [s.method, (pressed || disabled) && { opacity: 0.7 }]}
    >
      <IconTile name={icon} size={m.tx(44)} />
      <View style={{ flex: 1 }}>
        <Txt weight="bold">{title}</Txt>
        <Txt size="small" tone="muted">
          {sub}
        </Txt>
      </View>
      <Icon name="chevron-right" />
    </Pressable>
  );
}

const useS = makeStyles((m) => ({
  card: {
    backgroundColor: color.surface,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color.line,
    padding: m.sp(14),
    gap: m.xs,
  },
  method: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.sp(14),
    minHeight: m.tx(72),
    backgroundColor: color.surface,
    borderRadius: tokens.radius.card,
    borderWidth: 1,
    borderColor: color["line-input"],
    padding: m.sp(14),
  },
}));
