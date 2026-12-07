import {
  approveExpenseClaim,
  listExpenseClaims,
  problemCode,
  readFile,
  rejectExpenseClaim,
  type ExpenseClaim,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { Image, View } from "react-native";
import { categoryText, dayText } from "@/book";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Field, Note, Screen, s } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

const METHODS = ["cash", "upi", "bank", "card"] as const;
type Method = (typeof METHODS)[number];

/**
 * Expense claims to approve (owner; docs/adr/0032 §2). Approving asks how the person was paid back and writes the
 * expense to the book (MB- reference); rejecting needs a reason they will see. Needs the network. The receipt
 * photo (follow-up 1) loads only when asked, through GET /v1/files/{id}: a private, audit-logged link valid for at
 * most 5 minutes, fetched again each time it is opened and never kept on the phone.
 */
export default function Claims() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [claims, setClaims] = useState<ExpenseClaim[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [open, setOpen] = useState<{ id: string; mode: "approve" | "reject" } | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ text: string; tone: "info" | "danger" } | null>(null);
  const [busy, setBusy] = useState(false);
  const [receipt, setReceipt] = useState<{ id: string; url: string | null } | null>(null);

  const load = useCallback(() => {
    if (!property) return;
    withAuth((client) =>
      listExpenseClaims({ client, query: { property_id: property.id, status: "submitted" } }),
    ).then((r) => {
      if (r?.data) {
        setClaims(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [property, withAuth]);
  useFocusEffect(load);

  const showReceipt = async (c: ExpenseClaim) => {
    if (!c.receipt_upload_id) return;
    if (receipt?.id === c.id) return setReceipt(null);
    setReceipt({ id: c.id, url: null });
    const r = await withAuth((client) =>
      readFile({ client, path: { upload_id: c.receipt_upload_id ?? "" } }),
    ).catch(() => null);
    if (r?.data) setReceipt({ id: c.id, url: r.data.url });
    else {
      setReceipt(null);
      fail(r?.error);
    }
  };

  const fail = (e: unknown) =>
    setMsg({ text: errorMessage(locale, e ? problemCode(e) : "network_error"), tone: "danger" });

  const approve = async (c: ExpenseClaim) => {
    setBusy(true);
    const r = await withAuth((client) =>
      approveExpenseClaim({ client, path: { claim_id: c.id }, body: { method } }),
    ).catch(() => null);
    setBusy(false);
    if (!r?.data) return fail(r?.error);
    setMsg({ text: tr("claims.approved", { ref: r.data.entry_ref ?? "" }), tone: "info" });
    setOpen(null);
    load();
  };

  const reject = async (c: ExpenseClaim) => {
    if (reason.trim().length < 5)
      return setMsg({ text: tr("claims.rejectReason"), tone: "danger" });
    setBusy(true);
    const r = await withAuth((client) =>
      rejectExpenseClaim({ client, path: { claim_id: c.id }, body: { reason: reason.trim() } }),
    ).catch(() => null);
    setBusy(false);
    if (!r?.data) return fail(r?.error);
    setMsg({ text: tr("claims.rejectedDone"), tone: "info" });
    setOpen(null);
    setReason("");
    load();
  };

  return (
    <Screen title={tr("claims.title")} onRefresh={load}>
      <Txt size="small" tone="muted">
        {tr("claims.help")}
      </Txt>
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      {error && !claims && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!claims && !error && <StateView state="loading" />}
      {claims && claims.length === 0 && <StateView state="empty" message={tr("claims.none")} />}
      {(claims ?? []).map((c) => (
        <View key={c.id} style={s.panel}>
          <View style={{ flexDirection: "row", gap: 8 }}>
            <View style={{ flex: 1 }}>
              <Txt weight="semibold">
                {[categoryText(locale, c.category_key, c.category_name), c.vendor]
                  .filter(Boolean)
                  .join(" · ")}
              </Txt>
              <Txt size="small" tone="muted">
                {tr("claims.by", { name: c.submitted_by ?? "", date: dayText(c.spent_on) })} ·{" "}
                {c.ref}
              </Txt>
              {c.note && <Txt size="small">{c.note}</Txt>}
            </View>
            <Txt weight="semibold">{formatPaise(c.amount_paise)}</Txt>
          </View>
          {c.receipt_upload_id && (
            <>
              <Button
                label={tr(receipt?.id === c.id ? "claims.hideReceipt" : "claims.viewReceipt")}
                kind="secondary"
                onPress={() => void showReceipt(c)}
                testID={`claim-receipt-${c.ref}`}
              />
              {receipt?.id === c.id &&
                (receipt.url ? (
                  <Image
                    source={{ uri: receipt.url }}
                    accessibilityLabel={tr("claims.receiptAlt", { ref: c.ref })}
                    resizeMode="contain"
                    style={{ width: "100%", aspectRatio: 3 / 4 }}
                  />
                ) : (
                  <StateView state="loading" />
                ))}
            </>
          )}
          {open?.id === c.id && open.mode === "approve" ? (
            <>
              <Txt size="small" weight="medium" tone="secondary">
                {tr("claims.paidBack")}
              </Txt>
              <View style={s.rowWrap}>
                {METHODS.map((m) => (
                  <Chip
                    key={m}
                    label={tr(`method.${m}`)}
                    selected={m === method}
                    onPress={() => setMethod(m)}
                  />
                ))}
              </View>
              <View style={s.rowWrap}>
                <Button
                  label={tr("claims.approve")}
                  onPress={() => void approve(c)}
                  disabled={busy}
                  style={{ flexGrow: 1 }}
                />
                <Button
                  label={tr("action.cancel")}
                  kind="secondary"
                  onPress={() => setOpen(null)}
                  style={{ flexGrow: 1 }}
                />
              </View>
            </>
          ) : open?.id === c.id && open.mode === "reject" ? (
            <>
              <Field
                label={tr("claims.rejectReason")}
                value={reason}
                onChange={setReason}
                maxLength={300}
              />
              <View style={s.rowWrap}>
                <Button
                  label={tr("claims.reject")}
                  onPress={() => void reject(c)}
                  disabled={busy}
                  style={{ flexGrow: 1 }}
                />
                <Button
                  label={tr("action.cancel")}
                  kind="secondary"
                  onPress={() => setOpen(null)}
                  style={{ flexGrow: 1 }}
                />
              </View>
            </>
          ) : (
            <View style={s.rowWrap}>
              <Button
                label={tr("claims.approve")}
                onPress={() => {
                  setOpen({ id: c.id, mode: "approve" });
                  setMethod("cash");
                }}
                style={{ flexGrow: 1 }}
              />
              <Button
                label={tr("claims.reject")}
                kind="secondary"
                onPress={() => {
                  setOpen({ id: c.id, mode: "reject" });
                  setReason("");
                }}
                style={{ flexGrow: 1 }}
              />
            </View>
          )}
        </View>
      ))}
    </Screen>
  );
}
