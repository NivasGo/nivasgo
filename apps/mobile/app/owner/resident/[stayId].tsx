import {
  createPaymentLink,
  residentDetail,
  settlementStatementPdf,
  type ResidentDetail,
} from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  formatPaise,
  maskNumericDate,
  parseNumericDate,
  type MessageKey,
} from "@nivasgo/i18n";
import { File, Paths } from "expo-file-system";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import * as Sharing from "expo-sharing";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { useOffline } from "@/offline";
import type { PoliceStatus } from "@/queue-core";
import { useOwner, canSeeResidents } from "@/owner";
import { MeterCard } from "@/MeterCard";
import { RecordPayment } from "@/RecordPayment";
import { ResidentInvite } from "@/ResidentInvite";
import { Field, Note, QueueBanner, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { useMetrics } from "@/theme";
import { Button, Chip, StateView, Txt } from "@/ui";

const POLICE: PoliceStatus[] = ["not_started", "submitted", "verified", "rejected"];
const UUID = /^[0-9a-f-]{36}$/i;

/**
 * One resident (owner and warden only). Opening it is recorded in the activity log by the API. Police
 * verification, notice and payments received work offline (queued, sent once).
 */
export default function ResidentScreen() {
  const { stayId } = useLocalSearchParams<{ stayId: string }>();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { run } = useOffline();
  const { role, property } = useOwner();
  const s = useScreenStyles();
  const [d, setD] = useState<ResidentDetail | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [msg, setMsg] = useState<string | null>(null);
  const [notice, setNotice] = useState("");
  const [paying, setPaying] = useState(false);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!stayId || !UUID.test(stayId)) return setError("stay_not_found");
    withAuth((client) => residentDetail({ client, path: { stay_id: stayId } })).then((r) => {
      if (r?.data) {
        setD(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [stayId, withAuth]);
  useFocusEffect(load);

  const res = d?.resident;
  const label = res ? `${res.room_label} ${res.bed_label}` : "";
  const say = (r: { status: string; code?: string }, sent: string) =>
    setMsg(
      r.status === "sent"
        ? sent
        : r.status === "queued"
          ? tr("app.queue.queued")
          : errorMessage(locale, r.code ?? "generic"),
    );

  const police = async (status: PoliceStatus) => {
    const r = await run(
      { kind: "police_verification", stayId, status },
      `${tr("oc.col.police")}: ${tr(`police.${status}`)} · ${label}`,
    );
    say(r, tr("app.saved"));
    if (r.status === "sent") load();
  };

  // The settlement statement PDF goes through the phone's share sheet, then is deleted from the app's storage.
  const statementPdf = async (language: "en" | "te") => {
    setBusy(true);
    const r = await withAuth((client) =>
      settlementStatementPdf({
        client,
        path: { stay_id: stayId },
        query: { language },
        parseAs: "arrayBuffer",
      }),
    );
    setBusy(false);
    if (!r?.data)
      return setMsg(
        errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
      );
    const file = new File(Paths.cache, `settlement-${res?.stay_ref ?? "statement"}.pdf`);
    try {
      await file.write(new Uint8Array(r.data as unknown as ArrayBuffer));
      await Sharing.shareAsync(file.uri, {
        mimeType: "application/pdf",
        dialogTitle: tr("oc.set.download"),
      });
    } finally {
      if (file.exists) file.delete();
    }
  };

  const saveNotice = async () => {
    // Typed as DD/MM/YYYY (en-IN); the API gets ISO (follow-up 9).
    const date = parseNumericDate(notice);
    if (!date) return setMsg(tr("date.invalid"));
    const r = await run({ kind: "notice", stayId, date }, `${tr("oc.action.notice")} · ${label}`);
    say(r, tr("app.saved"));
    if (r.status === "sent") load();
  };

  const payLink = async () => {
    setBusy(true);
    const r = await withAuth((client) =>
      createPaymentLink({
        client,
        path: { stay_id: stayId },
        body: { purpose: "rent", send: true },
      }),
    );
    setBusy(false);
    setMsg(
      r?.data
        ? tr("oc.pay.linkSent", { name: res?.full_name.split(" ")[0] ?? "" })
        : errorMessage(
            locale,
            (r?.error as { code?: string } | undefined)?.code ?? "network_error",
          ),
    );
  };

  return (
    <Screen title={res ? `${res.full_name}` : tr("oc.action.viewResident")} onRefresh={load}>
      <QueueBanner />
      {error && !d && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!d && !error && <StateView state="loading" />}
      {d && res && (
        <>
          <Txt size="small" tone="muted">
            {tr("oc.res.logged")}
          </Txt>
          {msg && <Note>{msg}</Note>}
          <View style={s.panel}>
            <Txt weight="semibold">{tr("oc.room", { label })}</Txt>
            <Txt>
              {tr("oc.col.phone")}: {res.phone}
            </Txt>
            <Txt>
              {tr("oc.col.rent")}: {formatPaise(res.rent_paise)}
              {/* After move-out the deposit is in the settlement below (a ₹0 "held" would mislead). */}
              {!d.settlement &&
                ` · ${tr("oc.col.deposit")}: ${formatPaise(res.deposit_held_paise)}`}
            </Txt>
            {!d.settlement && res.pending_rent_paise > 0 && (
              <Txt tone="warn">
                {tr("oc.rentDue")}: {formatPaise(res.pending_rent_paise)}
              </Txt>
            )}
            <Txt size="small" tone="secondary">
              {tr("moveIn")} {formatDate(locale, new Date(res.move_in_date))} · {res.stay_ref}
              {res.expected_move_out_date && !res.move_out_date
                ? ` · ${tr("oc.notice.date")}: ${formatDate(locale, new Date(res.expected_move_out_date))}`
                : ""}
              {res.move_out_date
                ? ` · ${tr("oc.set.movedOut", { date: formatDate(locale, new Date(res.move_out_date)) })}`
                : ""}
            </Txt>
          </View>

          {d.settlement && (
            <View style={s.panel}>
              <Txt weight="semibold">{tr("oc.set.title")}</Txt>
              <Line
                label={tr("oc.set.rentCharged")}
                value={formatPaise(d.settlement.rent_charged_paise)}
              />
              <Line
                label={tr("oc.set.rentPaid")}
                value={formatPaise(d.settlement.rent_paid_paise)}
              />
              {d.settlement.rent_credits.map((c) => (
                <Line
                  key={c.period_start}
                  label={tr("oc.set.credit", {
                    from: formatDate(locale, new Date(c.period_start)),
                    to: formatDate(locale, new Date(c.period_end)),
                    stayed: c.days_stayed,
                    days: c.days_charged,
                  })}
                  value={formatPaise(c.amount_paise)}
                />
              ))}
              <Line
                label={tr("pendingRent")}
                value={formatPaise(d.settlement.pending_rent_paise)}
                tone={d.settlement.pending_rent_paise > 0 ? "warn" : undefined}
              />
              {d.settlement.rent_paid_ahead_paise > 0 && (
                <Line
                  label={tr("oc.set.paidAhead")}
                  value={formatPaise(d.settlement.rent_paid_ahead_paise)}
                />
              )}
              <Txt size="small" tone="secondary">
                {d.settlement.pending_rent_paise > 0
                  ? tr("oc.set.pendingNote")
                  : d.settlement.rent_paid_ahead_paise > 0
                    ? tr("oc.set.paidAheadNote")
                    : tr("oc.set.rentSettled")}
              </Txt>
              <Line label={tr("oc.mo.held")} value={formatPaise(d.settlement.deposit_held_paise)} />
              {d.settlement.deductions.length === 0 ? (
                <Line label={tr("oc.set.noDeductions")} value={formatPaise(0)} />
              ) : (
                d.settlement.deductions.map((x, i) => (
                  <Line
                    key={i}
                    label={tr("oc.set.deduction", { reason: x.reason })}
                    value={`− ${formatPaise(x.amount_paise)}`}
                  />
                ))
              )}
              <Line
                label={
                  d.settlement.refund_method
                    ? `${tr("oc.set.refund")} · ${tr(`method.${d.settlement.refund_method}` as MessageKey)}`
                    : tr("oc.set.refund")
                }
                value={formatPaise(d.settlement.refund_paise)}
                strong
              />
              <Txt size="small" tone={d.settlement.balanced ? "secondary" : "warn"}>
                {d.settlement.balanced ? tr("oc.mo.balanced") : tr("oc.set.unbalanced")}
              </Txt>
              <Button
                label={tr("oc.set.download")}
                onPress={() => void statementPdf("en")}
                kind="secondary"
                disabled={busy}
              />
              <Button
                label={tr("oc.set.downloadTe")}
                onPress={() => void statementPdf("te")}
                kind="secondary"
                disabled={busy}
              />
            </View>
          )}

          {res.consent_method === "pending" && (
            <Note tone="warn">{tr("oc.res.consentPending")}</Note>
          )}
          {canSeeResidents(role) && !res.move_out_date && (
            <ResidentInvite
              stayId={stayId}
              firstName={res.full_name.split(" ")[0] ?? ""}
              property={property?.name ?? ""}
              consentPending={res.consent_method === "pending"}
            />
          )}

          {!res.move_out_date && (
            <MeterCard
              stayId={stayId}
              firstName={res.full_name.split(" ")[0] ?? ""}
              onSaved={load}
            />
          )}

          <View style={s.panel}>
            <Txt weight="semibold">{tr("oc.col.police")}</Txt>
            <View style={s.rowWrap}>
              {POLICE.map((p) => (
                <Chip
                  key={p}
                  label={tr(`police.${p}`)}
                  selected={res.police_verification === p}
                  onPress={() => void police(p)}
                />
              ))}
            </View>
          </View>

          {res.pending_rent_paise > 0 && !res.move_out_date && (
            <View style={s.panel}>
              <Txt weight="semibold">{tr("oc.pay.record")}</Txt>
              {paying ? (
                <RecordPayment
                  stayId={stayId}
                  label={label}
                  suggestedPaise={res.pending_rent_paise}
                  onDone={(text) => {
                    setPaying(false);
                    setMsg(text);
                    load();
                  }}
                />
              ) : (
                <Button
                  label={tr("oc.pay.recordButton")}
                  onPress={() => setPaying(true)}
                  kind="secondary"
                />
              )}
              <Button
                label={tr("oc.pay.sendLink")}
                onPress={() => void payLink()}
                kind="secondary"
                disabled={busy}
              />
            </View>
          )}

          <View style={s.panel}>
            <Txt weight="semibold">{tr("oc.res.idDocs")}</Txt>
            <Txt>
              {tr(`doc.${d.id_type === "aadhaar" ? "aadhaar_masked" : d.id_type}` as MessageKey)} ·{" "}
              {d.id_masked}
            </Txt>
            <Txt size="small">
              {tr("oc.res.address")}: {d.permanent_address}
            </Txt>
            <Txt size="small">
              {tr("oc.res.emergency")}: {d.emergency_contact_name} · {d.emergency_contact_phone}
            </Txt>
          </View>

          {!res.move_out_date && (
            <View style={s.panel}>
              {!res.expected_move_out_date && (
                <>
                  <Field
                    label={tr("oc.notice.date")}
                    value={notice}
                    onChange={(v) => setNotice(maskNumericDate(v))}
                    keyboardType="number-pad"
                    placeholder={tr("date.placeholder")}
                    help={tr("app.dateHelp")}
                    maxLength={10}
                  />
                  <Button
                    label={tr("oc.notice.save")}
                    onPress={() => void saveNotice()}
                    kind="secondary"
                  />
                </>
              )}
              <Button
                label={tr("oc.action.moveOut")}
                onPress={() => router.push(`/owner/move-out/${stayId}`)}
                kind="secondary"
              />
            </View>
          )}
        </>
      )}
    </Screen>
  );
}

/** One settlement line: label on the left, amount on the right (wraps under it on narrow phones). */
function Line({
  label,
  value,
  tone,
  strong,
}: {
  label: string;
  value: string;
  tone?: "warn";
  strong?: boolean;
}) {
  const m = useMetrics();
  return (
    <View
      style={{
        flexDirection: "row",
        flexWrap: "wrap",
        justifyContent: "space-between",
        gap: m.sm,
      }}
    >
      <Txt tone={tone} weight={strong ? "semibold" : undefined} style={{ flexShrink: 1 }}>
        {label}
      </Txt>
      <Txt tone={tone} weight={strong ? "semibold" : undefined}>
        {value}
      </Txt>
    </View>
  );
}
