import {
  listClaimCategories,
  listExpenseClaims,
  type ClaimCategory,
  type ExpenseClaim,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { categoryText, dayText, istDay } from "@/book";
import { useLocale } from "@/locale";
import { rupeesToPaise } from "@/money";
import { useOffline } from "@/offline";
import { useOwner } from "@/owner";
import { Field, Note, QueueBanner, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

/**
 * Submit expense (docs/adr/0032 §2): staff, wardens and owners send what they paid out of pocket, with a receipt
 * photo, for the owner to approve. Works offline like Add expense (sent once, with its Idempotency-Key). Below:
 * my expenses and what happened to them (approved with the MB- reference, or rejected with the owner's reason).
 */
export default function SubmitExpense() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const { run, keepPhoto } = useOffline();
  const [cats, setCats] = useState<ClaimCategory[] | null>(null);
  const [mine, setMine] = useState<ExpenseClaim[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [daysBack, setDaysBack] = useState(0);
  const [vendor, setVendor] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [msg, setMsg] = useState<{ text: string; tone: "info" | "danger" } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    withAuth((client) => listClaimCategories({ client })).then((r) => {
      if (r?.data) {
        setCats(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
    withAuth((client) => listExpenseClaims({ client, query: { limit: 50 } })).then((r) => {
      if (r?.data) setMine(r.data.items.filter((c) => c.mine));
    });
  }, [withAuth]);
  useFocusEffect(load);

  const take = async () => {
    const perm = await ImagePicker.requestCameraPermissionsAsync();
    if (!perm.granted) return setMsg({ text: tr("book.app.cameraDenied"), tone: "danger" });
    const r = await ImagePicker.launchCameraAsync({
      mediaTypes: ["images"],
      quality: 0.6,
      exif: false,
    });
    if (!r.canceled && r.assets[0]) setPhoto(r.assets[0]);
  };

  const submit = async () => {
    const paise = rupeesToPaise(amount);
    if (!property || !paise || !category) {
      return setMsg({ text: errorMessage(locale, "validation_failed"), tone: "danger" });
    }
    setBusy(true);
    let kept: { uri: string; size: number } | null = null;
    if (photo) {
      kept = await keepPhoto(photo.uri).catch(() => null); // encrypted copy, sent now or later
      if (!kept) {
        setBusy(false);
        return setMsg({ text: errorMessage(locale, "generic"), tone: "danger" });
      }
    }
    const chosen = cats?.find((c) => c.id === category);
    const r = await run(
      {
        kind: "submit_expense_claim",
        propertyId: property.id,
        amountPaise: paise,
        categoryId: category,
        spentOn: istDay(daysBack),
        vendor: vendor.trim() || null,
        note: note.trim() || null,
        photo: kept
          ? { uri: kept.uri, contentType: photo?.mimeType ?? "image/jpeg", size: kept.size }
          : null,
      },
      `${tr("claims.submit.title")} · ${categoryText(locale, chosen?.key, chosen?.name)} · ${formatPaise(paise)}`,
    );
    setBusy(false);
    if (r.status === "failed") {
      return setMsg({ text: errorMessage(locale, r.code), tone: "danger" });
    }
    setMsg({ text: r.status === "sent" ? tr("app.saved") : tr("app.queue.queued"), tone: "info" });
    setAmount("");
    setVendor("");
    setNote("");
    setPhoto(null);
    load();
  };

  return (
    <Screen title={tr("claims.submit.title")} onRefresh={load}>
      <QueueBanner />
      <Txt size="small" tone="muted">
        {tr("claims.submit.help")}
      </Txt>
      {property && (
        <Txt size="small" tone="muted">
          {property.name}
        </Txt>
      )}
      <View style={s.panel}>
        <Field
          label={tr("book.form.amount")}
          value={amount}
          onChange={setAmount}
          keyboardType="decimal-pad"
          maxLength={12}
        />
        <Txt size="small" weight="medium" tone="secondary">
          {tr("book.form.category")}
        </Txt>
        {error && !cats && (
          <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
        )}
        {!cats && !error && <StateView state="loading" />}
        <View style={s.rowWrap}>
          {(cats ?? []).map((c) => (
            <Chip
              key={c.id}
              label={categoryText(locale, c.key, c.name)}
              selected={c.id === category}
              onPress={() => setCategory(c.id)}
            />
          ))}
        </View>
        <Txt size="small" weight="medium" tone="secondary">
          {tr("book.form.date")}
        </Txt>
        <View style={s.rowWrap}>
          <Chip label={tr("book.today")} selected={daysBack === 0} onPress={() => setDaysBack(0)} />
          <Chip
            label={tr("book.app.yesterday")}
            selected={daysBack === 1}
            onPress={() => setDaysBack(1)}
          />
        </View>
        <Field label={tr("book.form.paidTo")} value={vendor} onChange={setVendor} maxLength={80} />
        <Field label={tr("book.form.note")} value={note} onChange={setNote} maxLength={300} />
        <Button
          label={photo ? tr("book.app.retakeReceipt") : tr("book.app.takeReceipt")}
          onPress={() => void take()}
          kind="secondary"
        />
        {photo && (
          <View style={s.rowWrap}>
            <Txt size="small" tone="primary" style={{ flex: 1 }}>
              {tr("book.app.receiptAdded")}
            </Txt>
            <Button
              label={tr("book.app.removeReceipt")}
              kind="secondary"
              onPress={() => setPhoto(null)}
            />
          </View>
        )}
        <Button
          label={tr("claims.submit.save")}
          onPress={() => void submit()}
          disabled={busy || !property}
        />
      </View>
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}

      <Txt weight="semibold">{tr("claims.mine")}</Txt>
      {mine && mine.length === 0 && <StateView state="empty" message={tr("claims.mine.none")} />}
      {(mine ?? []).map((c) => (
        <View key={c.id} style={s.panel}>
          <View style={{ flexDirection: "row", gap: m.sm }}>
            <View style={{ flex: 1 }}>
              <Txt weight="semibold">{categoryText(locale, c.category_key, c.category_name)}</Txt>
              <Txt size="small" tone="muted">
                {[dayText(locale, c.spent_on), c.vendor, c.ref].filter(Boolean).join(" · ")}
              </Txt>
            </View>
            <Txt weight="semibold">{formatPaise(c.amount_paise)}</Txt>
          </View>
          <Txt size="small" tone={c.status === "rejected" ? "warn" : "secondary"}>
            {c.status === "approved"
              ? tr("claims.approvedAs", { ref: c.entry_ref ?? "" })
              : c.status === "rejected"
                ? tr("claims.rejectedWhy", { reason: c.reason ?? "" })
                : tr("claims.status.submitted")}
          </Txt>
        </View>
      ))}
    </Screen>
  );
}
