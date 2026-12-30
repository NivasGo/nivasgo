import {
  listShortlist,
  listingCards,
  type ListingCard as Card,
  type ShortlistPage,
} from "@nivasgo/api-client";
import { errorMessage } from "@nivasgo/i18n";
import { router, useFocusEffect } from "expo-router";
import { useCallback, useState } from "react";
import { FlatList, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { publicApi } from "@/data";
import { deviceShortlist } from "@/device-shortlist";
import { ListingCard } from "@/ListingCard";
import { useLocale } from "@/locale";
import { useSession } from "@/session";
import { color, makeStyles, useMetrics } from "@/theme";
import { Button, StateView, Txt } from "@/ui";

/**
 * Saved listings (refreshed whenever the tab is opened): the account's when logged in, else the ones kept
 * on this device (merged into the account at login).
 */
export default function Shortlist() {
  const { locale, tr } = useLocale();
  const { user, withAuth } = useSession();
  const s = useS();
  const m = useMetrics();
  const [page, setPage] = useState<ShortlistPage | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [device, setDevice] = useState<Card[] | null>(null);

  const load = useCallback(() => {
    if (!user) {
      void deviceShortlist().then(async (ids) => {
        if (!ids.length) return setDevice([]);
        const { data } = await listingCards({ client: publicApi, query: { ids } });
        setDevice(data ?? []);
      });
      return;
    }
    withAuth((client) => listShortlist({ client, query: { limit: 50 } })).then((r) => {
      if (r?.data) {
        setPage(r.data);
        setError(null);
      } else setError((r?.error as { code?: string } | undefined)?.code ?? "network_error");
    });
  }, [user, withAuth]);
  useFocusEffect(load);

  return (
    <SafeAreaView style={s.screen} edges={["left", "right"]}>
      <View style={s.head}>
        <Txt weight="bold" size="h3" accessibilityRole="header">
          {tr("shortlist.title")}
        </Txt>
      </View>
      {!user ? (
        <FlatList
          data={device ?? []}
          keyExtractor={(c) => c.id}
          contentContainerStyle={s.pad}
          ItemSeparatorComponent={() => <View style={{ height: m.md }} />}
          ListHeaderComponent={
            <View style={{ gap: m.sm }}>
              <Txt>{tr("shortlist.deviceNote")}</Txt>
              <Button label={tr("login")} onPress={() => router.push("/login")} />
            </View>
          }
          ListEmptyComponent={
            device ? (
              <StateView state="empty" message={tr("shortlist.empty")} />
            ) : (
              <StateView state="loading" />
            )
          }
          renderItem={({ item }) => <ListingCard card={item} />}
        />
      ) : error ? (
        <StateView state="error" message={errorMessage(locale, error)} onRetry={load} />
      ) : !page ? (
        <StateView state="loading" />
      ) : (
        <FlatList
          data={page.items}
          keyExtractor={(i) => i.property_id}
          contentContainerStyle={s.pad}
          ItemSeparatorComponent={() => <View style={{ height: m.md }} />}
          ListEmptyComponent={<StateView state="empty" message={tr("shortlist.empty")} />}
          renderItem={({ item }) => (
            <View style={{ gap: m.xs }}>
              {(!item.listed || !item.fresh) && (
                <Txt size="small" tone="warn">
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

const useS = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color["surface-subtle"] },
  head: {
    paddingHorizontal: m.edge,
    paddingVertical: m.lg,
    backgroundColor: color.surface,
    borderBottomWidth: 1,
    borderBottomColor: color.line,
  },
  pad: { paddingHorizontal: m.edge, paddingVertical: m.lg, gap: m.md },
}));
