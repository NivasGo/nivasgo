import {
  addCashCount,
  bookSummary,
  listCashCounts,
  problemCode,
  type BookSummary,
  type CashCount,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { dayText, differenceText } from "@/book";
import { useLocale } from "@/locale";
import { rupeesToPaise } from "@/money";
import { useOwner } from "@/owner";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/**
 * Count cash (docs/adr/0032 §1): what is in the drawer, saved next to what the book expects; the difference is
 * shown, never corrected. Needs the network (the expected figure is the book's at that moment).
 */
export default function CashCountScreen() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [sum, setSum] = useState<BookSummary | null>(null);
  const [counts, setCounts] = useState<CashCount[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [counted, setCounted] = useState("");
  const [note, setNote] = useState("");
  const [msg, setMsg] = useState<{ text: string; tone: "info" | "danger" } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!property) return;
    const query = { property_id: property.id };
    void Promise.all([
      withAuth((client) => bookSummary({ client, query })),
      withAuth((client) => listCashCounts({ client, query })),
    ]).then(([a, b]) => {
      if (a?.data && b?.data) {
        setSum(a.data);
        setCounts(b.data);
        setError(null);
      } else {
        const e = (a?.error ?? b?.error) as { code?: string } | undefined;
        setError(e?.code ?? "network_error");
      }
    });
  }, [property, withAuth]);
  useFocusEffect(load);

  const save = async () => {
    // Zero is a real count (an empty drawer).
    const paise = counted.trim() === "0" ? 0 : rupeesToPaise(counted);
    if (!property || paise === null) {
      return setMsg({ text: errorMessage(locale, "validation_failed"), tone: "danger" });
    }
    setBusy(true);
    const r = await withAuth((client) =>
      addCashCount({
        client,
        body: { property_id: property.id, counted_paise: paise, note: note.trim() || null },
      }),
    ).catch(() => null);
    setBusy(false);
    if (!r?.data) {
      return setMsg({
        text: errorMessage(locale, r?.error ? problemCode(r.error) : "network_error"),
        tone: "danger",
      });
    }
    setMsg({
      text: `${tr("book.counts.saved")} ${differenceText(locale, r.data.difference_paise)}`,
      tone: "info",
    });
    setCounted("");
    setNote("");
    load();
  };

  return (
    <Screen title={tr("book.countCash")} onRefresh={load}>
      {error && !sum && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!sum && !error && <StateView state="loading" />}
      {sum && (
        <View style={s.panel}>
          <Txt size="small" tone="muted">
            {tr("book.counts.help")}
          </Txt>
          <Txt weight="semibold">
            {tr("book.counts.expected", { amount: formatPaise(sum.cash.balance_paise) })}
          </Txt>
          <Field
            label={tr("book.counts.counted")}
            value={counted}
            onChange={setCounted}
            keyboardType="decimal-pad"
            maxLength={12}
          />
          <Field label={tr("book.form.note")} value={note} onChange={setNote} maxLength={300} />
          <Button
            label={tr("book.counts.save")}
            onPress={() => void save()}
            disabled={busy || !counted.trim()}
          />
        </View>
      )}
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      {counts && (
        <View style={s.panel}>
          <Txt weight="semibold">{tr("book.counts.title")}</Txt>
          {counts.length === 0 && <Txt tone="muted">{tr("book.counts.none")}</Txt>}
          {counts.slice(0, 10).map((c) => (
            <View key={c.id} style={{ paddingVertical: m.xs }}>
              <Txt>
                {tr("book.counts.line", {
                  date: dayText(locale, c.counted_on),
                  counted: formatPaise(c.counted_paise),
                  expected: formatPaise(c.expected_paise),
                })}
              </Txt>
              <Txt size="small" tone={c.difference_paise === 0 ? "muted" : "warn"}>
                {differenceText(locale, c.difference_paise)}
                {c.by ? ` · ${c.by}` : ""}
              </Txt>
            </View>
          ))}
        </View>
      )}
    </Screen>
  );
}
