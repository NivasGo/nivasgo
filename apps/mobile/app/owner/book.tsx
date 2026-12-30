import { bookSummary, listBookRows, type BookRow, type BookSummary } from "@nivasgo/api-client";
import { errorMessage, formatPaise, profitText } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { categoryText, dayText, differenceText, signed } from "@/book";
import { useLocale } from "@/locale";
import { canSeeResidents, useOwner } from "@/owner";
import { QueueBanner, Row, Screen, useScreenStyles } from "@/screen";
import { useMetrics } from "@/theme";
import { useSession } from "@/session";
import { Button, StateView, Txt } from "@/ui";

/**
 * Income & expenses for the chosen property (docs/adr/0032 §1): cash and bank balances, deposits held (not
 * income), this month's received / spent / profit, the last cash count, bills to pay, and the entries of this
 * month (rent from the ledger included, never copied). Reversals, categories and reports are on the web.
 */
export default function Book() {
  const s = useScreenStyles();
  const m = useMetrics();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property, role } = useOwner();
  const [sum, setSum] = useState<BookSummary | null>(null);
  const [rows, setRows] = useState<BookRow[] | null>(null);
  const [cursor, setCursor] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  // This month is still running: a loss is "so far".
  const month = profitText(locale, sum?.month_totals.profit_paise ?? 0, true);

  const load = useCallback(() => {
    if (!property) return;
    const query = { property_id: property.id };
    void Promise.all([
      withAuth((client) => bookSummary({ client, query })),
      withAuth((client) => listBookRows({ client, query: { ...query, limit: 30 } })),
    ]).then(([a, b]) => {
      if (a?.data && b?.data) {
        setSum(a.data);
        setRows(b.data.items);
        setCursor(b.data.next_cursor);
        setError(null);
      } else {
        const e = (a?.error ?? b?.error) as { code?: string } | undefined;
        setError(e?.code ?? "network_error");
      }
    });
  }, [property, withAuth]);
  useFocusEffect(load);

  const more = () => {
    if (!property || !cursor) return;
    void withAuth((client) =>
      listBookRows({ client, query: { property_id: property.id, limit: 30, cursor } }),
    ).then((r) => {
      if (!r?.data) return;
      const next = r.data;
      setRows((x) => [...(x ?? []), ...next.items]);
      setCursor(next.next_cursor);
    });
  };

  if (!canSeeResidents(role)) {
    return (
      <Screen title={tr("book.app.title")}>
        <StateView state="error" message={errorMessage(locale, "forbidden")} />
      </Screen>
    );
  }

  return (
    <Screen title={tr("book.app.title")} onRefresh={load}>
      <QueueBanner />
      {error && !sum && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!sum && !error && <StateView state="loading" />}
      {sum && (
        <View style={s.panel}>
          <View style={s.rowWrap}>
            <View style={{ flex: 1, minWidth: m.tx(140) }}>
              <Txt size="small" tone="muted">
                {tr("book.cash")}
              </Txt>
              <Txt size="h3" weight="bold">
                {formatPaise(sum.cash.balance_paise)}
              </Txt>
            </View>
            <View style={{ flex: 1, minWidth: m.tx(140) }}>
              <Txt size="small" tone="muted">
                {tr("book.bank")}
              </Txt>
              <Txt size="h3" weight="bold">
                {formatPaise(sum.bank.balance_paise)}
              </Txt>
            </View>
          </View>
          {sum.month_totals.profit_paise < 0 ? (
            // A loss reads as on Money (owner walk fixes 2026-12-07): red, in words, no "-₹".
            <View testID="book-month-loss">
              <Txt size="small">
                {tr("money.soFar")}: {tr("book.received")} {formatPaise(sum.month_totals.in_paise)}{" "}
                · {tr("book.spent")} {formatPaise(sum.month_totals.out_paise)}
              </Txt>
              <Txt size="small" weight="medium" tone="danger">
                {month.sentence} · {month.amount}
              </Txt>
            </View>
          ) : (
            <Txt size="small">
              {tr("book.monthLine", {
                in: formatPaise(sum.month_totals.in_paise),
                out: formatPaise(sum.month_totals.out_paise),
                profit: month.amount,
              })}
            </Txt>
          )}
          <Txt size="small" tone="muted">
            {tr("book.depositsHeld")}: {formatPaise(sum.deposits_held_paise)} ·{" "}
            {tr("book.depositsHelp")}
          </Txt>
          <Txt size="small" tone="muted">
            {sum.last_count
              ? `${tr("book.lastCount", {
                  date: dayText(locale, sum.last_count.counted_on),
                  amount: formatPaise(sum.last_count.counted_paise),
                })} · ${differenceText(locale, sum.last_count.difference_paise)}`
              : tr("book.noCount")}
          </Txt>
        </View>
      )}
      <View style={s.rowWrap}>
        <Button
          label={tr("book.addExpense")}
          onPress={() => router.push("/owner/book-add")}
          style={{ flexGrow: 1 }}
        />
        <Button
          label={tr("book.addIncome")}
          kind="secondary"
          onPress={() => router.push("/owner/book-add?direction=in")}
          style={{ flexGrow: 1 }}
        />
      </View>
      <View style={s.panel}>
        <Row label={tr("book.countCash")} onPress={() => router.push("/owner/cash-count")} />
        <Row
          label={tr("book.tab.bills")}
          detail={
            sum && sum.bills_open > 0
              ? tr("book.billsOpen", {
                  count: sum.bills_open,
                  amount: formatPaise(sum.bills_open_paise),
                })
              : tr("book.bills.none")
          }
          onPress={() => router.push("/owner/bills")}
        />
      </View>
      {rows && (
        <View style={s.panel}>
          <Txt weight="semibold">{tr("book.entries")}</Txt>
          {rows.length === 0 && <Txt tone="muted">{tr("book.none")}</Txt>}
          {rows.map((r) => (
            <View
              key={`${r.source}:${r.source_id}`}
              style={{ flexDirection: "row", gap: m.sm, paddingVertical: m.sp(6) }}
            >
              <View style={{ flex: 1 }}>
                <Txt>{categoryText(locale, r.category_key, r.category_name)}</Txt>
                <Txt size="small" tone="muted">
                  {[
                    dayText(locale, r.entry_date),
                    tr(r.account === "cash" ? "book.cash" : "book.bank"),
                    r.vendor,
                    r.ref,
                  ]
                    .filter(Boolean)
                    .join(" · ")}
                </Txt>
                {!r.in_profit && (
                  <Txt size="small" tone="muted">
                    {tr("book.notInProfit")}
                  </Txt>
                )}
              </View>
              <Txt weight="semibold" tone={r.direction === "in" ? "available" : "ink"}>
                {signed(r.direction, r.amount_paise)}
              </Txt>
            </View>
          ))}
          {cursor && <Button label={tr("book.more")} kind="secondary" onPress={more} />}
        </View>
      )}
    </Screen>
  );
}
