import {
  getListing,
  myOpenRequests,
  requestBooking,
  requestVisit,
  updateMe,
  visitSlots,
  type BookingIn,
  type VisitIn,
} from "@nivasgo/api-client";
import {
  bookingRequestError,
  errorMessage,
  floorText,
  formatDate,
  formatPaise,
  formatTime,
  type MessageKey,
} from "@nivasgo/i18n";
import { router, useFocusEffect, useLocalSearchParams } from "expo-router";
import { useCallback, useMemo, useState } from "react";
import {
  Image,
  PixelRatio,
  Pressable,
  ScrollView,
  Switch,
  useWindowDimensions,
  View,
} from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { DatePicker } from "@/DatePicker";
import { istToday, moveInQuickPicks } from "@/date-core";
import { EmailInput, Field, MobileInput, TermsSwitch } from "@/auth-fields";
import { ResendLink } from "@/VerifyBanner";
import { publicApi, useApi } from "@/data";
import { useLocale } from "@/locale";
import { rentUnit, roomTypeText } from "@/listing-text";
import { pickPhotoUrl } from "@/photo-core";
import { firstOpenRoom, roomKey } from "@/search-core";
import { Sheet } from "@/Sheet";
import { guestSheetOpen } from "@/sheet-core";
import { useSession } from "@/session";
import { color, makeStyles, tokens, useMetrics } from "@/theme";
import { Button, Chip, StateView, Txt } from "@/ui";

const istDay = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));

// Schedule visit / Request to book (docs/design/screens/tenant/Request.dc.html). Not logged in: "Log in"
// or "Continue as guest" (name, email, mobile; the request waits for the link emailed to them, ADR 0036).
export default function RequestScreen() {
  const { width: guestWidth } = useWindowDimensions();
  const {
    slug,
    type,
    room: roomParam,
  } = useLocalSearchParams<{ slug: string; type?: string; room?: string }>();
  const { locale, tr } = useLocale();
  const s = useS();
  const m = useMetrics();
  const { user, withAuth, guestRequest } = useSession();
  const listing = useApi(() => getListing({ client: publicApi, path: { slug } }), `l:${slug}`);
  const slotsQ = useApi(() => visitSlots({ client: publicApi, path: { slug } }), `s:${slug}`);
  const open = useApi(
    async () => (await withAuth((client) => myOpenRequests({ client }))) ?? { data: undefined },
    `open:${user?.id}`,
  );
  const [tab, setTab] = useState<"visit" | "book">(type === "book" ? "book" : "visit");
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const slots = useMemo(() => slotsQ.data?.slots ?? [], [slotsQ.data]);
  const days = useMemo(() => [...new Set(slots.map(istDay))], [slots]);
  const [day, setDay] = useState<string | null>(null);
  const [slot, setSlot] = useState<string | null>(null);
  const [video, setVideo] = useState(false);
  const [note, setNote] = useState("");
  const [room, setRoom] = useState<number | null>(null); // null: the room chosen on the listing
  const [stay, setStay] = useState<1 | 3 | 6 | 12>(6);
  const [moveInIso, setMoveInIso] = useState(() => istToday(7));
  const [name, setName] = useState("");
  const [occupation, setOccupation] = useState("");
  const [consent, setConsent] = useState(false);
  const [asGuest, setAsGuest] = useState(false);
  const [g, setG] = useState({ name: "", phone: "", email: "", terms: false });
  // A guest's request waits for the link emailed to them (docs/adr/0036 §6): this says so.
  const [guestSent, setGuestSent] = useState<string | null>(null);
  // The signed-in account's email isn't verified yet: the reason, with Resend link.
  const [unverified, setUnverified] = useState(false);
  const [focused, setFocused] = useState(false);
  useFocusEffect(
    useCallback(() => {
      setFocused(true);
      return () => setFocused(false);
    }, []),
  );
  // This screen is a tab that stays mounted: each time it is opened it starts afresh for the visit or booking asked for.
  useFocusEffect(
    useCallback(() => {
      setTab(type === "book" ? "book" : "visit");
      setRoom(null);
      setDay(null);
      setSlot(null);
      setNote("");
      setConsent(false);
      setAsGuest(false);
      setGuestSent(null);
      setError(null);
    }, [type]),
  );
  if (guestSent) {
    return (
      <SafeAreaView style={s.screen} edges={["left", "right"]}>
        <View style={s.pad} accessibilityLiveRegion="polite">
          <Txt weight="bold" size="h3" accessibilityRole="header">
            {tr("signup.checkEmail")}
          </Txt>
          <Txt>{tr("guest.checkEmailText", { email: guestSent })}</Txt>
          <Button label={tr("signup.continue")} onPress={() => router.back()} />
        </View>
      </SafeAreaView>
    );
  }
  if (!user && !asGuest) {
    // A bottom sheet over the listing: what you're asking for, then Log in or Continue as guest. Closing goes back.
    const gl = listing.data;
    const gr =
      gl?.rooms.find((r) => roomKey(r) === roomParam) ??
      (gl ? gl.rooms[firstOpenRoom(gl.rooms, gl.fresh)] : undefined);
    return (
      <SafeAreaView style={s.screen} edges={["left", "right"]}>
        {/* The listing stays visible behind the sheet (photo and name), not a blank page. */}
        {gl && (
          <View accessibilityElementsHidden importantForAccessibility="no-hide-descendants">
            {gl.photos[0] && (
              <Image
                source={{ uri: pickPhotoUrl(gl.photos[0], guestWidth, PixelRatio.get()) }}
                style={{ width: guestWidth, aspectRatio: 4 / 3 }}
              />
            )}
            <View style={{ paddingHorizontal: m.edge, paddingVertical: m.lg }}>
              <Txt size="h3" weight="bold">
                {gl.name}
              </Txt>
            </View>
          </View>
        )}
        <Sheet
          open={guestSheetOpen(focused, !!user, asGuest)}
          onClose={() => router.back()}
          title={tr("guest.sheetTitle")}
          testID="guest-sheet"
        >
          {gl && (
            <View style={s.guestSummary} accessibilityLabel={gl.name}>
              <Txt weight="semibold">{gl.name}</Txt>
              <Txt size="small" tone="muted">
                {locale === "te" && gl.locality_te ? gl.locality_te : gl.locality}
              </Txt>
              {gr && (
                <Txt size="small">
                  {roomTypeText(locale, gr)} · {formatPaise(gr.rent_paise)}{" "}
                  {rentUnit(locale, gr.sharing)}
                </Txt>
              )}
            </View>
          )}
          {/* Balanced lines so the last word never sits alone. */}
          <Txt textBreakStrategy="balanced">{tr("guest.choose")}</Txt>
          <Button label={tr("login")} onPress={() => router.push("/login")} />
          <Button label={tr("guest.continue")} kind="secondary" onPress={() => setAsGuest(true)} />
        </Sheet>
      </SafeAreaView>
    );
  }
  const l = listing.data;
  if (!l)
    return (
      <StateView
        state={listing.loading ? "loading" : "error"}
        message={tr("search.error")}
        onRetry={listing.reload}
      />
    );
  const bookable = l.fresh ? l.rooms.filter((r) => (r.available_beds ?? 0) > 0) : [];
  // The listing's cost sheet sends the chosen room type (search-core.roomKey); start on it when it has a bed.
  const roomIndex =
    room ??
    Math.max(
      0,
      bookable.findIndex((r) => roomKey(r) === roomParam),
    );
  const chosen = bookable[roomIndex];
  const activeDay = day ?? days[0];

  // Sent: this form leaves the tabs' history first, so back from Bookings & visits goes to the listing, not an empty form.
  const done = () => {
    if (router.canGoBack()) router.back();
    router.navigate("/bookings");
  };

  /** Guest: the request waits until they open the link emailed to them. */
  const submitAsGuest = async (request: { visit: VisitIn } | { booking: BookingIn }) => {
    if (g.name.trim().length < 2 || g.phone.length !== 10 || !g.email.trim()) {
      return setError(errorMessage(locale, "validation_failed"));
    }
    if (!g.terms) return setError(errorMessage(locale, "terms_not_accepted"));
    setBusy(true);
    setError(null);
    const r = await guestRequest(
      {
        phone: `+91${g.phone}`,
        name: g.name.trim(),
        email: g.email.trim(),
        acceptTerms: g.terms,
        language: locale,
      },
      request,
    );
    setBusy(false);
    if (r)
      setError(
        "booking" in request
          ? bookingRequestError(locale, r.code, request.booking.move_in_date)
          : errorMessage(locale, r.code, r.retryAfter),
      );
    else setGuestSent(g.email.trim());
  };

  const submit = async () => {
    if (!user) {
      if (tab === "visit") {
        if (!slot) return setError(errorMessage(locale, "slot_unavailable"));
        return submitAsGuest({
          visit: {
            property_id: l.id,
            slot_at: slot,
            mode: video ? "video" : "in_person",
            note: note || null,
          },
        });
      }
      if (!consent) return setError(tr("book.consentNeeded"));
      if (!chosen) return;
      return submitAsGuest({
        booking: {
          property_id: l.id,
          sharing: chosen.sharing,
          ac: chosen.ac,
          attached_bath: chosen.attached_bath,
          rent_paise: chosen.rent_paise,
          move_in_date: moveInIso,
          stay_months: stay,
          occupation: occupation || null,
          share_consent: true,
        },
      });
    }
    setBusy(true);
    setError(null);
    let code: string | null = null;
    if (!user.name && name.trim().length >= 2) {
      const u = await withAuth((client) => updateMe({ client, body: { name: name.trim() } }));
      if (!u?.data) code = (u?.error as { code?: string })?.code ?? "validation_failed";
    } else if (!user.name) code = "validation_failed";
    if (code) {
      // fall through to the error below
    } else if (tab === "visit") {
      if (!slot) code = "slot_unavailable";
      else {
        const r = await withAuth((client) =>
          requestVisit({
            client,
            body: {
              property_id: l.id,
              slot_at: slot,
              mode: video ? "video" : "in_person",
              note: note || null,
            },
          }),
        );
        code = r?.data ? null : ((r?.error as { code?: string })?.code ?? "unauthenticated");
      }
    } else if (!consent) {
      setError(tr("book.consentNeeded"));
      setBusy(false);
      return;
    } else if (chosen) {
      {
        const r = await withAuth((client) =>
          requestBooking({
            client,
            body: {
              property_id: l.id,
              sharing: chosen.sharing,
              ac: chosen.ac,
              attached_bath: chosen.attached_bath,
              rent_paise: chosen.rent_paise,
              move_in_date: moveInIso,
              stay_months: stay,
              occupation: occupation || null,
              share_consent: true,
            },
          }),
        );
        code = r?.data ? null : ((r?.error as { code?: string })?.code ?? "unauthenticated");
      }
    }
    setBusy(false);
    setUnverified(code === "email_not_verified");
    if (code) setError(bookingRequestError(locale, code, moveInIso));
    else done();
  };

  const roomText = (r: (typeof bookable)[number]) =>
    `${r.sharing === 1 ? tr("sharing.single") : tr("sharing.n", { n: r.sharing })} · ${r.ac ? tr("room.ac") : tr("room.nonAc")} · ${r.attached_bath ? tr("room.attachedBath") : tr("room.commonBath")}${r.shares_description && r.floors?.length ? ` · ${floorText(locale, r.floors)}` : ""} · ${formatPaise(r.rent_paise)}`;

  return (
    <SafeAreaView style={s.screen} edges={["left", "right"]}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <View style={s.head}>
          {/* The same ‹ as the listing's bar: back to the listing (the tabs keep a history); opened from a link, the listing. */}
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={tr("app.back")}
            testID="screen-back"
            onPress={() =>
              router.canGoBack() ? router.back() : router.navigate(`/listing/${slug}`)
            }
            style={s.back}
          >
            <Txt size="h3">‹</Txt>
          </Pressable>
          <Txt weight="bold" size="h3" accessibilityRole="header" style={s.headTitle}>
            {l.name}
          </Txt>
        </View>
        <Txt size="small" tone="muted" testID="payee-owner">
          {tr("payee.owner", { name: l.payee_name })}
        </Txt>
        {open.data && (
          <Txt size="small" tone="muted">
            {tr("request.openLimit", { limit: open.data.limit, open: open.data.open })}
          </Txt>
        )}
        <View style={s.row}>
          <Chip
            label={tr("scheduleVisit")}
            selected={tab === "visit"}
            onPress={() => setTab("visit")}
          />
          <Chip
            label={tr("requestToBook")}
            selected={tab === "book"}
            onPress={() => setTab("book")}
          />
        </View>
        {tab === "visit" ? (
          slots.length === 0 ? (
            <Txt tone="secondary">{tr("visit.noSlots")}</Txt>
          ) : (
            <>
              <Txt weight="bold">{tr("visit.pickDay")}</Txt>
              <ScrollView
                horizontal
                contentContainerStyle={s.row}
                showsHorizontalScrollIndicator={false}
              >
                {days.map((d) => (
                  <Chip
                    key={d}
                    label={formatDate(locale, new Date(`${d}T12:00:00+05:30`))}
                    selected={d === activeDay}
                    onPress={() => (setDay(d), setSlot(null))}
                  />
                ))}
              </ScrollView>
              <Txt weight="bold">{tr("visit.hours")}</Txt>
              <View style={[s.row, { flexWrap: "wrap" }]}>
                {slots
                  .filter((x) => istDay(x) === activeDay)
                  .map((x) => (
                    <Chip
                      key={x}
                      label={formatTime(new Date(x))}
                      selected={slot === x}
                      onPress={() => setSlot(x)}
                    />
                  ))}
              </View>
              {slotsQ.data?.video_visits && (
                <View style={s.switchRow}>
                  <Txt>{tr("visit.video")}</Txt>
                  <Switch
                    value={video}
                    onValueChange={setVideo}
                    accessibilityLabel={tr("visit.video")}
                  />
                </View>
              )}
              <Field
                label="visit.note"
                value={note}
                onChangeText={setNote}
                maxLength={300}
                multiline
                style={{ minHeight: m.tx(tokens.layout.grid * 8), textAlignVertical: "top" }}
              />
              <Txt size="small" tone="muted">
                {tr("visit.replyInfo", { hours: slotsQ.data?.respond_hours ?? 12 })}
              </Txt>
            </>
          )
        ) : bookable.length === 0 ? (
          <Txt tone="secondary">{tr("book.noRooms")}</Txt>
        ) : (
          <>
            <Txt weight="bold">{tr("rooms.type")}</Txt>
            <View style={{ gap: m.sm }}>
              {bookable.map((r, i) => (
                <Chip
                  key={i}
                  label={roomText(r)}
                  selected={roomIndex === i}
                  onPress={() => setRoom(i)}
                />
              ))}
            </View>
            <DatePicker
              label={tr("filters.moveIn")}
              value={moveInIso}
              onChange={setMoveInIso}
              min={istToday()}
              quick={moveInQuickPicks(istToday())}
              testID="move-in"
            />
            <Txt weight="bold">{tr("book.stay")}</Txt>
            <View style={[s.row, { flexWrap: "wrap" }]}>
              {([1, 3, 6, 12] as const).map((months) => (
                <Chip
                  key={months}
                  label={tr(`stay.${months}` as MessageKey)}
                  selected={stay === months}
                  onPress={() => setStay(months)}
                />
              ))}
            </View>
            <Field
              label="book.occupation"
              value={occupation}
              onChangeText={setOccupation}
              maxLength={60}
            />
            {chosen && (
              <View style={s.summary}>
                <Txt>
                  {tr("book.rent")}: {formatPaise(chosen.rent_paise)}
                </Txt>
                <Txt>
                  {tr("book.deposit")}: {formatPaise(chosen.deposit_paise)}
                </Txt>
                <Txt weight="bold">
                  {tr("bookingAmount")}: {formatPaise(l.booking_amount_paise)}
                </Txt>
                <Txt size="small" tone="muted">
                  {tr("book.payInfo", { hours: slotsQ.data?.hold_hours ?? 24 })}
                </Txt>
              </View>
            )}
            <View style={s.switchRow}>
              <Txt style={{ flex: 1 }}>{tr("book.consent")}</Txt>
              <Switch
                testID="book-consent"
                value={consent}
                onValueChange={setConsent}
                accessibilityLabel={tr("book.consent")}
              />
            </View>
          </>
        )}
        {!user && (
          <View style={s.guest}>
            <Txt weight="bold">{tr("guest.details")}</Txt>
            <Txt size="small" tone="muted">
              {tr("guest.detailsHelp")}
            </Txt>
            <Field
              label="signup.name"
              value={g.name}
              onChangeText={(name) => setG({ ...g, name })}
              maxLength={80}
            />
            <EmailInput value={g.email} onChange={(email) => setG({ ...g, email })} />
            <MobileInput value={g.phone} onChange={(phone) => setG({ ...g, phone })} />
            <TermsSwitch value={g.terms} onChange={(terms) => setG({ ...g, terms })} />
          </View>
        )}
        {user && !user.name && (
          <Field label="request.yourName" value={name} onChangeText={setName} maxLength={80} />
        )}
        {error && (
          <Txt tone="danger" accessibilityRole="alert">
            {error}
          </Txt>
        )}
        {unverified && <ResendLink />}
        {tab === "visit" && slot && (
          // The chosen day and time, above the button: with them in it the button wrapped on a narrow phone.
          <Txt weight="semibold" testID="visit-chosen">
            {`${formatDate(locale, new Date(slot))}, ${formatTime(new Date(slot))}`}
          </Txt>
        )}
        <Button
          label={
            tab === "visit"
              ? slot
                ? tr("scheduleVisit")
                : tr("visit.pickTime")
              : tr("requestToBook")
          }
          onPress={submit}
          testID="request-submit"
          disabled={busy || (tab === "visit" ? !slot : !chosen)}
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const useS = makeStyles((m) => ({
  screen: { flex: 1, backgroundColor: color.surface },
  pad: { paddingHorizontal: m.edge, paddingVertical: m.lg, gap: m.md },
  head: { flexDirection: "row", alignItems: "center", marginLeft: -m.md },
  back: {
    minWidth: tokens.touchTarget,
    minHeight: tokens.touchTarget,
    alignItems: "center",
    justifyContent: "center",
  },
  headTitle: { flex: 1 },
  guestSummary: {
    gap: m.sp(2),
    padding: m.md,
    borderRadius: tokens.radius.card,
    backgroundColor: color["surface-subtle"],
  },
  row: { flexDirection: "row", flexWrap: "wrap", gap: m.sm },
  switchRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: m.md,
    minHeight: tokens.touchTarget,
  },
  summary: {
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.control,
    padding: m.md,
    gap: m.xs,
  },
  guest: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.control,
    padding: m.md,
    gap: m.sp(10),
  },
}));
