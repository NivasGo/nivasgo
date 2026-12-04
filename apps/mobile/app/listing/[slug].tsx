import { getListing } from "@nivasgo/api-client";
import { typeWho } from "@/ListingCard";
import {
  bedsAvailableText,
  errorMessage,
  formatClock,
  formatDayMonth,
  formatDistance,
  formatPaise,
  freshnessText,
  listText,
  type MessageKey,
} from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import type { ReactNode } from "react";
import {
  FlatList,
  Image,
  Pressable,
  ScrollView,
  StyleSheet,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { publicApi, useApi } from "@/data";
import { useLocale } from "@/locale";
import { useShortlisted } from "@/shortlist";
import { color, tokens } from "@/theme";
import { Button, StateView, Txt, styles as ui } from "@/ui";

function Section({ title, children }: { title: string; children: ReactNode }) {
  return (
    <View style={s.section}>
      <Txt weight="bold" size="h3" accessibilityRole="header">
        {title}
      </Txt>
      {children}
    </View>
  );
}

// Listing (docs/design/screens/tenant/Listing.dc.html). Visit and booking actions arrive in phase 4.
export default function ListingScreen() {
  const { slug } = useLocalSearchParams<{ slug: string }>();
  const { locale, tr } = useLocale();
  const { width } = useWindowDimensions();
  const q = useApi(() => getListing({ client: publicApi, path: { slug } }), `listing:${slug}`);
  const l = q.data;
  const shortlist = useShortlisted(l?.id);

  if (q.loading && !l) return <StateView state="loading" />;
  if (!l)
    return (
      <SafeAreaView style={s.screen}>
        <StateView
          state="error"
          message={errorMessage(locale, q.error ?? "generic")}
          onRetry={q.reload}
        />
        <Button
          label={tr("notFound.home")}
          kind="secondary"
          onPress={() => router.replace("/")}
          style={{ margin: 16 }}
        />
      </SafeAreaView>
    );

  const place = locale === "te" && l.locality_te ? l.locality_te : l.locality;
  const city = locale === "te" ? l.city_te : l.city;
  const roomText = (r: { sharing: number; ac: boolean; attached_bath: boolean }) =>
    [
      r.sharing === 1 ? tr("sharing.single") : tr("sharing.n", { n: r.sharing }),
      r.ac ? tr("room.ac") : tr("room.nonAc"),
      r.attached_bath ? tr("room.attachedBath") : tr("room.commonBath"),
    ].join(" · ");
  const meals = l.meals.map((m) => tr(`meal.${m}`));
  const rules = [
    ...(l.gate_closes_at ? [tr("rule.gate", { time: formatClock(l.gate_closes_at) })] : []),
    tr("rule.notice", { days: l.notice_days }),
    ...(l.visitors_until ? [tr("rule.visitors", { time: formatClock(l.visitors_until) })] : []),
    ...l.house_rules.map((r) => tr(`rule.${r}` as MessageKey)),
  ];

  return (
    <SafeAreaView style={s.screen} edges={["top", "bottom"]}>
      <View style={s.topBar}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={tr("nav.home")}
          onPress={() => (router.canGoBack() ? router.back() : router.replace("/"))}
          style={s.back}
        >
          <Txt size="h3">‹</Txt>
        </Pressable>
        <Txt weight="semibold" numberOfLines={1} style={{ flex: 1 }}>
          {l.name}
        </Txt>
      </View>
      <ScrollView>
        {l.photos.length > 0 ? (
          <FlatList
            horizontal
            pagingEnabled
            data={l.photos}
            keyExtractor={(p) => p.url}
            showsHorizontalScrollIndicator={false}
            renderItem={({ item, index }) => (
              <Image
                source={{ uri: item.url }}
                style={{ width, height: 240, backgroundColor: color["surface-subtle"] }}
                accessibilityLabel={`${tr("listing.photoAlt", { label: tr(`photo.label.${item.label}` as MessageKey), name: l.name })} (${index + 1}/${l.photos.length})`}
              />
            )}
          />
        ) : (
          <View style={[s.noPhoto, { width }]}>
            <Txt tone="muted">{tr("card.noPhoto")}</Txt>
          </View>
        )}

        <View style={s.body}>
          <View style={{ gap: 4 }}>
            <Txt size="label" tone="accent">
              {typeWho(locale, l)}
            </Txt>
            <Txt size="h1" accessibilityRole="header">
              {l.name}
            </Txt>
            {l.verified && (
              <View style={ui.badge}>
                <Txt size="label" weight="semibold" tone="primary">
                  {tr("verified")}
                </Txt>
              </View>
            )}
            <Txt tone="secondary">
              {tr(`audience.${l.gender_policy}`)} · {place}, {city}
            </Txt>
            {l.rent_from_paise != null && (
              <Txt size="h3" weight="bold">
                {formatPaise(l.rent_from_paise)}
                <Txt tone="muted"> {tr("listing.perBedMonth")}</Txt>
              </Txt>
            )}
            {l.fresh ? (
              <Txt weight="medium" tone="available">
                {bedsAvailableText(locale, l.available_beds)}
                {l.last_verified_at ? ` · ${freshnessText(locale, l.last_verified_at)}` : ""}
              </Txt>
            ) : (
              <View style={s.warn}>
                <Txt weight="semibold" tone="warn">
                  {tr("listing.stale.title")}
                </Txt>
                <Txt size="small" tone="warn">
                  {tr("listing.stale.body")}
                </Txt>
              </View>
            )}
          </View>

          <Section title={tr("tab.rooms")}>
            {l.rooms.map((r, i) => (
              <View key={i} style={s.room}>
                <View style={{ flex: 1 }}>
                  <Txt>{roomText(r)}</Txt>
                  <Txt size="small" tone="muted">
                    {tr("rooms.deposit")}: {formatPaise(r.deposit_paise)}
                  </Txt>
                </View>
                <View style={{ alignItems: "flex-end" }}>
                  <Txt weight="semibold">{formatPaise(r.rent_paise)}</Txt>
                  <Txt size="small" tone={r.available_beds ? "available" : "muted"}>
                    {r.available_beds == null
                      ? tr("rooms.notConfirmed")
                      : r.available_beds > 0
                        ? bedsAvailableText(locale, r.available_beds)
                        : r.next_available_on
                          ? tr("rooms.fullFrom", { date: formatDayMonth(r.next_available_on) })
                          : tr("rooms.full")}
                  </Txt>
                </View>
              </View>
            ))}
          </Section>

          {l.amenities.length > 0 && (
            <Section title={tr("tab.amenities")}>
              <Txt>{l.amenities.map((a) => tr(`amenity.${a}` as MessageKey)).join(" · ")}</Txt>
            </Section>
          )}

          <Section title={tr("tab.food")}>
            <Txt>
              {l.food_included && meals.length
                ? tr("menu.meals", { meals: listText(locale, meals) })
                : tr("food.notProvided")}
              {l.veg_only ? ` ${tr("menu.vegOnly")}` : ""}
            </Txt>
          </Section>

          <Section title={tr("tab.rules")}>
            {rules.map((r) => (
              <Txt key={r}>• {r}</Txt>
            ))}
          </Section>

          <Section title={tr("tab.verification")}>
            {l.verification.checks.length === 0 && !l.verification.cctv ? (
              <Txt tone="secondary">{tr("verification.none")}</Txt>
            ) : (
              <>
                {l.verification.checks.map((c) => (
                  <Txt key={c.kind}>
                    ✓ {tr(`check.${c.kind}`)} ·{" "}
                    <Txt size="small" tone="muted">
                      {c.valid_until
                        ? tr("check.validTill", { date: formatDayMonth(c.valid_until) })
                        : tr("check.noExpiry")}
                    </Txt>
                  </Txt>
                ))}
                {l.verification.cctv && (
                  <Txt>
                    {tr("check.cctv", {
                      working: l.verification.cctv.cameras_working,
                      total: l.verification.cctv.cameras_total,
                    })}
                  </Txt>
                )}
              </>
            )}
          </Section>

          <Section title={tr("tab.location")}>
            <Txt size="small" tone="secondary">
              {tr("location.approx")}
            </Txt>
            {l.nearby.map((n) => (
              <Txt key={n.name} size="small">
                {(locale === "te" && n.name_te) || n.name} · {formatDistance(locale, n.distance_m)}
              </Txt>
            ))}
          </Section>
          <Txt size="label" weight="semibold">
            {tr("listing.managedBy", { name: l.manager_name })}
          </Txt>
          <View style={{ gap: 8 }}>
            {l.fresh && l.rooms.some((r) => r.available_beds) && (
              <Button
                kind="secondary"
                label={tr("requestToBook")}
                onPress={() => router.push(`/request/${l.slug}?type=book`)}
              />
            )}
            <Txt size="small" tone="muted">
              {tr("listing.noPaymentNow", { amount: formatPaise(l.booking_amount_paise) })}
            </Txt>
            {shortlist.error && (
              <Txt size="small" tone="danger" accessibilityRole="alert">
                {shortlist.error}
              </Txt>
            )}
            <Button
              kind="secondary"
              label={shortlist.saved ? `♥ ${tr("shortlist.saved")}` : `♡ ${tr("shortlist.add")}`}
              accessibilityLabel={tr(
                shortlist.saved ? "shortlist.removeNamed" : "shortlist.addNamed",
                { name: l.name },
              )}
              onPress={shortlist.toggle}
              disabled={shortlist.busy}
            />
          </View>
        </View>
      </ScrollView>
      <View style={s.bar}>
        <View style={{ flex: 1 }}>
          {l.rent_from_paise != null && (
            <>
              <Txt size="small" tone="muted">
                {tr("search.startsFrom")}
              </Txt>
              <Txt size="lead" weight="semibold" style={{ fontVariant: ["tabular-nums"] }}>
                {formatPaise(l.rent_from_paise)}
                <Txt size="small" tone="muted">
                  {" "}
                  {tr("card.aMonth")}
                </Txt>
              </Txt>
            </>
          )}
        </View>
        <Button
          label={tr("scheduleVisit")}
          onPress={() => router.push(`/request/${l.slug}?type=visit`)}
        />
      </View>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.surface },
  topBar: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    paddingHorizontal: 8,
    minHeight: 48,
  },
  back: { width: 44, height: 44, alignItems: "center", justifyContent: "center" },
  noPhoto: {
    height: 160,
    alignItems: "center",
    justifyContent: "center",
    backgroundColor: color["surface-subtle"],
  },
  body: { padding: 16, gap: 20 },
  section: { gap: 8 },
  room: {
    flexDirection: "row",
    gap: 12,
    paddingVertical: 8,
    borderTopWidth: 1,
    borderTopColor: color.line,
  },
  warn: {
    backgroundColor: color["warn-bg"],
    borderRadius: tokens.radius.control,
    padding: 12,
    gap: 4,
  },
  bar: {
    flexDirection: "row",
    alignItems: "center",
    paddingHorizontal: 16,
    paddingVertical: 10,
    gap: 12,
    borderTopWidth: 1,
    borderTopColor: color.line,
    backgroundColor: color.surface,
  },
});
