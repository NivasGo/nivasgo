import { listBookCategories, type BookCategory } from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import * as ImagePicker from "expo-image-picker";
import { useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { categoryText, istDay } from "@/book";
import { useLocale } from "@/locale";
import { rupeesToPaise } from "@/money";
import { useOffline } from "@/offline";
import { useOwner } from "@/owner";
import { Field, Note, QueueBanner, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

const METHODS = ["cash", "upi", "bank", "card"] as const;
type Method = (typeof METHODS)[number];

/**
 * Add expense (or income with ?direction=in) for the chosen property, with an optional receipt photo taken
 * with the camera. Works offline: the entry (and the encrypted photo) waits on the phone and is sent once,
 * with its Idempotency-Key, when the network is back. Categories need one load while online.
 */
export default function BookAdd() {
  const s = useScreenStyles();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const { run, keepPhoto } = useOffline();
  const params = useLocalSearchParams<{ direction?: string }>();
  const direction: "in" | "out" = params.direction === "in" ? "in" : "out";
  const [cats, setCats] = useState<BookCategory[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [amount, setAmount] = useState("");
  const [category, setCategory] = useState<string | null>(null);
  const [method, setMethod] = useState<Method>("cash");
  const [daysBack, setDaysBack] = useState(0);
  const [vendor, setVendor] = useState("");
  const [note, setNote] = useState("");
  const [photo, setPhoto] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [msg, setMsg] = useState<{ text: string; tone: "info" | "danger" } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    withAuth((client) => listBookCategories({ client })).then((r) => {
      if (r?.data) {
        setCats(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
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

  // Cash would go below ₹0 (Srini's blocker 2026-12-06): ask, never save it silently.
  const [cashWouldBe, setCashWouldBe] = useState<number | null>(null);

  const submit = async (confirmNegativeCash = false) => {
    setCashWouldBe(null);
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
        kind: "add_book_entry",
        propertyId: property.id,
        direction,
        amountPaise: paise,
        method,
        categoryId: category,
        entryDate: istDay(daysBack),
        vendor: vendor.trim() || null,
        note: note.trim() || null,
        photo: kept
          ? { uri: kept.uri, contentType: photo?.mimeType ?? "image/jpeg", size: kept.size }
          : null,
        confirmNegativeCash,
      },
      `${categoryText(locale, chosen?.key, chosen?.name)} · ${formatPaise(paise)}`,
    );
    setBusy(false);
    if (
      r.status === "failed" &&
      r.code === "book_cash_negative" &&
      r.counts?.cash_would_be_paise != null
    ) {
      setMsg(null);
      return setCashWouldBe(r.counts.cash_would_be_paise);
    }
    if (r.status === "failed") {
      return setMsg({ text: errorMessage(locale, r.code), tone: "danger" });
    }
    setMsg({ text: r.status === "sent" ? tr("app.saved") : tr("app.queue.queued"), tone: "info" });
    setAmount("");
    setVendor("");
    setNote("");
    setPhoto(null);
  };

  const options = (cats ?? []).filter((c) => c.direction === direction && !c.hidden);
  const title = tr(direction === "in" ? "book.addIncome" : "book.addExpense");

  return (
    <Screen title={title}>
      <QueueBanner />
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
          {options.map((c) => (
            <Chip
              key={c.id}
              label={categoryText(locale, c.key, c.name)}
              selected={c.id === category}
              onPress={() => setCategory(c.id)}
            />
          ))}
        </View>
        <Txt size="small" weight="medium" tone="secondary">
          {tr(direction === "in" ? "book.form.receivedBy" : "book.form.paidBy")}
        </Txt>
        <View style={s.rowWrap}>
          {METHODS.map((m) => (
            <Chip
              key={m}
              label={tr(`method.${m}`)}
              selected={m === method}
              onPress={() => {
                setMethod(m);
                setCashWouldBe(null);
              }}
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
        <Field
          label={tr(direction === "in" ? "book.form.receivedFrom" : "book.form.paidTo")}
          value={vendor}
          onChange={setVendor}
          maxLength={80}
        />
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
        {cashWouldBe !== null && (
          <View style={s.panel} testID="book-cash-negative">
            <Note tone="danger">
              {tr("book.cashNegative", { amount: `−${formatPaise(Math.abs(cashWouldBe))}` })}
            </Note>
            <Button
              label={tr("book.cashNegative.useUpi")}
              kind="secondary"
              onPress={() => {
                setMethod("upi");
                setCashWouldBe(null);
              }}
            />
            <Button
              label={tr("book.cashNegative.saveAnyway")}
              kind="secondary"
              disabled={busy}
              onPress={() => void submit(true)}
            />
          </View>
        )}
        <Button
          label={tr(direction === "in" ? "book.form.saveIncome" : "book.form.saveExpense")}
          onPress={() => void submit()}
          disabled={busy || !property}
        />
      </View>
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
    </Screen>
  );
}
