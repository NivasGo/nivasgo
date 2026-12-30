import { bookSummary, pendingRent, type BookSummary } from "@nivasgo/api-client";
import { errorMessage, formatPaise, monthBehindText } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { View } from "react-native";
import { PropertyLine } from "@/PropertyLine";
import { useLocale } from "@/locale";
import { useOwner } from "@/owner";
import { Row, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

/**
 * Money (the second owner tab; Srini, 2026-12-07): "So far this month" first, Record rent and Add expense, then
 * Pending rent, Income & expenses and expense claims. Figures come from the API (book summary), never summed here.
 */
export default function OwnerMoney() {
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property, role } = useOwner();
  const s = useScreenStyles();
  const m = useMetrics();
  const [sum, setSum] = useState<BookSummary | null>(null);
  const [pending, setPending] = useState<number | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!property) return;
    void withAuth((client) => bookSummary({ client, query: { property_id: property.id } })).then(
      (r) => {
        if (r?.data) {
          setSum(r.data);
          setError(null);
        } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
      },
    );
    // Pending rent for the "So far this month" reasons: the API's total, never summed here.
    void withAuth((client) =>
      pendingRent({ client, query: { limit: 1, property_id: property.id } }),
    ).then((r) => setPending(r?.data ? r.data.total_paise : null));
  }, [property, withAuth]);
  useFocusEffect(load);

  return (
    <Screen
      title={tr("oc.nav.money")}
      back={false}
      brand
      right={<PropertyLine compact />}
      onRefresh={load}
    >
      <View style={{ flexDirection: "row", gap: m.sm }}>
        <Button
          label={tr("today.short.recordRent")}
          kind="brand"
          onPress={() => router.push("/owner/rent")}
          style={{ flex: 1 }}
          testID="money-record-rent"
        />
        <Button
          label={tr("today.short.addExpense")}
          kind="secondary"
          onPress={() => router.push("/owner/book-add")}
          style={{ flex: 1 }}
          testID="money-add-expense"
        />
      </View>
      {error && !sum && (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      )}
      {!sum && !error && <StateView state="loading" />}
      {sum && (
        <View style={s.panel} testID="money-profit">
          {/* Behind: "Loss ₹32,489" in red under "So far this month" (no "Profit"), like the web, with a plain
              sentence and its reasons, never "-₹" (Srini, 2026-12-07). */}
          <Txt size="small" tone="muted">
            {tr(sum.month_totals.profit_paise < 0 ? "money.soFar" : "money.profitSoFar")}
          </Txt>
          <Txt size="h2" weight="bold" tone={sum.month_totals.profit_paise < 0 ? "danger" : "ink"}>
            {sum.month_totals.profit_paise < 0
              ? tr("money.loss", { amount: formatPaise(Math.abs(sum.month_totals.profit_paise)) })
              : formatPaise(sum.month_totals.profit_paise)}
          </Txt>
          {sum.month_totals.profit_paise < 0 && (
            <Txt weight="medium" tone="danger" testID="money-behind">
              {monthBehindText(locale, {
                profitPaise: sum.month_totals.profit_paise,
                salariesPaidOn: sum.month_salaries_paid_on,
                pendingRentPaise: pending,
              }) ?? ""}
            </Txt>
          )}
          <Txt size="small" tone="muted">
            {tr("book.received")} {formatPaise(sum.month_totals.in_paise)} · {tr("book.spent")}{" "}
            {formatPaise(sum.month_totals.out_paise)}
          </Txt>
        </View>
      )}
      <View style={s.panelList}>
        <Row
          testID="money-rent"
          icon="rupee"
          label={tr("oc.kpi.pending")}
          onPress={() => router.navigate("/owner/rent")}
        />
        <Row
          testID="money-upi"
          icon="rupee"
          label={tr("uo.title")}
          onPress={() => router.push("/owner/upi")}
        />
        <Row icon="book" label={tr("book.app.title")} onPress={() => router.push("/owner/book")} />
        {role === "owner" && (
          <Row
            testID="money-payment-settings"
            icon="card"
            label={tr("uo.ps.title")}
            onPress={() => router.push("/owner/payment-settings")}
          />
        )}
        {role === "owner" && (
          <Row
            testID="money-claims"
            icon="wallet"
            label={tr("claims.title")}
            onPress={() => router.push("/owner/claims")}
          />
        )}
      </View>
    </Screen>
  );
}
