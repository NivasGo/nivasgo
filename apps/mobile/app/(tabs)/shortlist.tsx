import { listShortlist, type ShortlistPage } from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, StyleSheet, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { ListingCard } from "@/ListingCard";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { color } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

/** Saved listings of the signed-in person (refreshed whenever the tab is opened). */
export default function Shortlist() {
  const { locale, tr } = useLocale();
  const { user, withAuth } = useSession();
  const [page, setPage] = useState<ShortlistPage | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(() => {
    if (!user) return;
    withAuth((client) => listShortlist({ client, query: { limit: 50 } })).then((r) => {
      if (r?.data) {
        setPage(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [user, withAuth]);
  useFocusEffect(load);

  return (
    <SafeAreaView style={s.screen} edges={["top"]}>
      <View style={s.head}>
        <Txt weight="bold" size={22} accessibilityRole="header">
          {tr("shortlist.title")}
        </Txt>
      </View>
      {!user ? (
        <View style={s.pad}>
          <Txt>{tr("shortlist.loginTitle")}</Txt>
          <Button label={tr("login")} onPress={() => router.push("/login")} />
        </View>
      ) : error ? (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      ) : !page ? (
        <StateView state="loading" />
      ) : (
        <FlatList
          data={page.items}
          keyExtractor={(i) => i.property_id}
          contentContainerStyle={s.pad}
          ItemSeparatorComponent={() => <View style={{ height: 12 }} />}
          ListEmptyComponent={<StateView state="empty" message={tr("shortlist.empty")} />}
          renderItem={({ item }) => (
            <View style={{ gap: 4 }}>
              {(!item.listed || !item.fresh) && (
                <Txt size={12} tone="warn">
                  {!item.listed ? tr("shortlist.notListed") : tr("listing.stale.title")}
                </Txt>
              )}
              <ListingCard card={item.listing} />
            </View>
          )}
        />
      )}
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color["ground-muted"] },
  head: {
    padding: 16,
    backgroundColor: color.ground,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  pad: { padding: 16, gap: 12 },
});
