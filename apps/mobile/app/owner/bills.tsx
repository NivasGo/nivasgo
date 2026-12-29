import {
  listBookBills,
  payBookBill,
  problemCode,
  skipBookBill,
  type BookBill,
} from "@nivasgo/api-client";
import { errorMessage, formatPaise } from "@nivasgo/i18n";
import { useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { categoryText, dayText, istDay } from "@/book";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/**
 * Bills to pay (docs/adr/0032 §1): recurring expenses whose day has come. "Mark paid" writes the expense to the
 * book (MB- reference); "Skip" needs a reason. Needs the network. Recurring items are set up on the web.
 */
export default function Bills() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property, role } = useOwner();
  const [bills, setBills] = useState<BookBill[] | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [skipping, setSkipping] = useState<string | null>(null);
  const [reason, setReason] = useState("");
  const [msg, setMsg] = useState<{ text: string; tone: "info" | "danger" } | null>(null);
  const [busy, setBusy] = useState(false);

  const load = useCallback(() => {
    if (!property) return;
    withAuth((client) => listBookBills({ client, query: { property_id: property.id } })).then(
      (r) => {
        if (r?.data) {
          setBills(r.data);
          setError(null);
        } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
      },
    );
  }, [property, withAuth]);
  useFocusEffect(load);

  const fail = (e: unknown) =>
    setMsg({ text: errorMessage(locale, e ? problemCode(e) : "network_error"), tone: "danger" });

  const pay = async (d: BookBill) => {
    setBusy(true);
    const r = await withAuth((client) =>
      payBookBill({ client, path: { bill_id: d.id }, body: {} }),
    ).catch(() => null);
    setBusy(false);
    if (!r?.data) return fail(r?.error);
    setMsg({ text: tr("book.bills.paidDone", { ref: r.data.ref }), tone: "info" });
    load();
  };

  const skip = async (d: BookBill) => {
    if (reason.trim().length < 5) {
      return setMsg({ text: tr("book.bills.skipReason"), tone: "danger" });
    }
    setBusy(true);
    const r = await withAuth((client) =>
      skipBookBill({ client, path: { bill_id: d.id }, body: { reason: reason.trim() } }),
    ).catch(() => null);
    setBusy(false);
    if (!r?.data) return fail(r?.error);
    setMsg({ text: tr("book.bills.skippedDone"), tone: "info" });
    setSkipping(null);
    setReason("");
    load();
  };

  const today = istDay();
  return (
    <Screen title={tr("book.bills.title")} onRefresh={load}>
      {msg && <Note tone={msg.tone}>{msg.text}</Note>}
      {error && !bills && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!bills && !error && <StateView state="loading" />}
      {bills && bills.length === 0 && <StateView state="empty" message={tr("book.bills.none")} />}
      {(bills ?? []).map((d) => (
        <View key={d.id} style={s.panel}>
          <View style={{ flexDirection: "row", gap: m.sm }}>
            <View style={{ flex: 1 }}>
              <Txt weight="semibold">{categoryText(locale, d.category_key, d.category_name)}</Txt>
              <Txt size="small" tone={d.due_on < today ? "warn" : "muted"}>
                {[
                  d.due_on < today ? tr("book.bills.overdue") : null,
                  tr("book.bills.dueOn", { date: dayText(locale, d.due_on) }),
                  d.vendor,
                  tr(`method.${d.method}`),
                ]
                  .filter(Boolean)
                  .join(" · ")}
              </Txt>
              {d.staff_member_id && (
                <Txt size="small" tone="muted">
                  {tr("book.bills.salaryNote", { name: d.vendor ?? "" })}
                </Txt>
              )}
            </View>
            <Txt weight="semibold">{formatPaise(d.amount_paise)}</Txt>
          </View>
          {skipping === d.id ? (
            <>
              <Field
                label={tr("book.bills.skipReason")}
                value={reason}
                onChange={setReason}
                maxLength={300}
              />
              <View style={s.rowWrap}>
                <Button
                  label={tr("book.bills.skip")}
                  onPress={() => void skip(d)}
                  disabled={busy}
                  style={{ flexGrow: 1 }}
                />
                <Button
                  label={tr("action.cancel")}
                  kind="secondary"
                  onPress={() => setSkipping(null)}
                  style={{ flexGrow: 1 }}
                />
              </View>
            </>
          ) : (
            <View style={s.rowWrap}>
              {/* Salaries are paid by the owner (staff.manage), as on Staff. */}
              {(role === "owner" || !d.staff_member_id) && (
                <Button
                  label={tr("book.bills.markPaid")}
                  onPress={() => void pay(d)}
                  disabled={busy}
                  style={{ flexGrow: 1 }}
                />
              )}
              <Button
                label={tr("book.bills.skip")}
                kind="secondary"
                onPress={() => {
                  setSkipping(d.id);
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
