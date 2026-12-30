import {
  moveOut,
  previewMoveOut,
  problemCode,
  residentDetail,
  type ResidentDetail,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { rupeesToPaise } from "@/money";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

type Line = { reason: string; amount: string };
const METHODS = ["upi", "cash", "bank"] as const;

/**
 * Move-out: deductions from the deposit, each with a reason the resident sees; the rest is refunded.
 * Deductions + refund must equal the deposit held (the API checks it too). Needs the network.
 */
export default function MoveOut() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { stayId } = useLocalSearchParams<{ stayId: string }>();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const [d, setD] = useState<ResidentDetail | null>(null);
  const [lines, setLines] = useState<Line[]>([]);
  const [method, setMethod] = useState<"online" | (typeof METHODS)[number] | null>(null);
  const [ref, setRef] = useState("");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  // Pending rent once moved out today: the last period prorated like the first (the API's move-out preview).
  const [pendingPaise, setPendingPaise] = useState<number | null>(null);

  useEffect(() => {
    withAuth((client) => residentDetail({ client, path: { stay_id: stayId } })).then((r) =>
      r?.data ? setD(r.data) : setError(errorMessage(locale, problemCode(r?.error))),
    );
    withAuth((client) => previewMoveOut({ client, path: { stay_id: stayId } })).then(
      (r) => r?.data && setPendingPaise(r.data.pending_rent_paise),
    );
  }, [stayId, withAuth, locale]);

  const held = d?.resident.deposit_held_paise ?? 0;
  const parsed = lines.map((l) => ({ reason: l.reason.trim(), paise: rupeesToPaise(l.amount) }));
  const deducted = parsed.reduce((a, l) => a + (l.paise ?? 0), 0);
  const refund = held - deducted;
  const valid = refund >= 0 && parsed.every((l) => l.paise && l.reason.length >= 3);
  // Online: back through the gateway to the deposit the resident paid online (only up to that amount).
  const onlineMax = d?.online_refund_max_paise ?? 0;
  const canOnline = refund > 0 && refund <= onlineMax;
  const chosen = method ?? (onlineMax > 0 && held <= onlineMax ? "online" : "upi");
  const how = chosen === "online" && !canOnline ? "upi" : chosen;

  const submit = async () => {
    if (!valid) return setError(tr("oc.mo.unbalanced"));
    setBusy(true);
    setError(null);
    const r = await withAuth((client) =>
      moveOut({
        client,
        path: { stay_id: stayId },
        body: {
          deductions: parsed.map((l) => ({ amount_paise: l.paise as number, reason: l.reason })),
          refund_paise: refund,
          refund_method: refund > 0 ? how : null,
          refund_ref: how === "online" ? null : ref.trim() || null,
        },
      }),
    );
    setBusy(false);
    if (r?.data) router.replace("/owner/beds");
    else
      setError(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
  };

  if (!d)
    return (
      <Screen title={tr("oc.action.moveOut")}>
        {error ? <Note tone="danger">{error}</Note> : <StateView state="loading" />}
      </Screen>
    );
  const res = d.resident;
  return (
    <Screen
      title={tr("oc.mo.title", { name: res.full_name, room: res.room_label, bed: res.bed_label })}
    >
      {(pendingPaise ?? res.pending_rent_paise) > 0 && (
        <Note tone="warn">
          {tr("oc.mo.pendingNote", {
            amount: formatPaise(pendingPaise ?? res.pending_rent_paise),
          })}
        </Note>
      )}
      <View style={s.panel}>
        <Txt weight="semibold">{tr("oc.mo.deductions")}</Txt>
        <Txt size="small" tone="muted">
          {tr("oc.mo.deductionsHelp")}
        </Txt>
        {lines.map((l, i) => (
          <View key={i} style={{ gap: m.sm }}>
            <Field
              label={tr("oc.mo.reason")}
              value={l.reason}
              onChange={(v) =>
                setLines((x) => x.map((y, j) => (j === i ? { ...y, reason: v } : y)))
              }
              maxLength={200}
            />
            <Field
              label={tr("oc.mo.amount")}
              value={l.amount}
              onChange={(v) =>
                setLines((x) => x.map((y, j) => (j === i ? { ...y, amount: v } : y)))
              }
              keyboardType="decimal-pad"
            />
            <Button
              label={tr("oc.mo.remove")}
              kind="secondary"
              onPress={() => setLines((x) => x.filter((_, j) => j !== i))}
            />
          </View>
        ))}
        <Button
          label={tr("oc.mo.addDeduction")}
          kind="secondary"
          onPress={() => setLines((x) => [...x, { reason: "", amount: "" }])}
        />
      </View>
      <View style={s.panel}>
        <Txt weight="semibold">{tr("oc.mo.settlement")}</Txt>
        <Txt>
          {tr("oc.mo.held")}: {formatPaise(held)}
        </Txt>
        <Txt>
          {tr("oc.mo.deducted")}: {formatPaise(deducted)}
        </Txt>
        <Txt weight="semibold">
          {tr("oc.mo.refund", { name: res.full_name.split(" ")[0] ?? "" })}:{" "}
          {formatPaise(Math.max(refund, 0))}
        </Txt>
        <Txt tone={refund >= 0 ? "primary" : "danger"}>
          {refund >= 0 ? tr("oc.mo.balanced") : tr("oc.mo.unbalanced")}
        </Txt>
        {refund > 0 && (
          <>
            <Txt size="small" weight="medium" tone="secondary">
              {tr("oc.mo.refundBy")}
            </Txt>
            <View style={s.rowWrap}>
              {canOnline && (
                <Chip
                  label={tr("oc.mo.online")}
                  selected={how === "online"}
                  onPress={() => setMethod("online")}
                />
              )}
              {METHODS.map((m) => (
                <Chip
                  key={m}
                  label={tr(`method.${m}`)}
                  selected={how === m}
                  onPress={() => setMethod(m)}
                />
              ))}
            </View>
            {onlineMax > 0 && !canOnline && (
              <Txt size="small" tone="muted">
                {tr("oc.mo.onlineUpTo", { amount: formatPaise(onlineMax) })}
              </Txt>
            )}
            {how === "online" ? (
              <Txt size="small" tone="muted">
                {tr("oc.mo.onlineNote", { name: res.full_name.split(" ")[0] ?? "" })}
              </Txt>
            ) : (
              <Field label={tr("oc.mi.ref")} value={ref} onChange={setRef} maxLength={64} />
            )}
          </>
        )}
      </View>
      {error && <Note tone="danger">{error}</Note>}
      <Button label={tr("oc.mo.submit")} onPress={() => void submit()} disabled={busy || !valid} />
    </Screen>
  );
}
