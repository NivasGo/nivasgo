import {
  getListing,
  myOpenRequests,
  requestBooking,
  requestVisit,
  updateMe,
  visitSlots,
  type BookingIn,
  type Client,
  type VisitIn,
} from "@nivasgo/api-client";
import {
  errorMessage,
  floorText,
  formatDate,
  formatPaise,
  formatTime,
  type MessageKey,
} from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useMemo, useState } from "react";
import { ScrollView, StyleSheet, Switch, TextInput, View } from "react-native";
import { SafeAreaView } from "react-native-safe-area-context";
import { CodeInput, EmailInput, Field, MobileInput, TermsSwitch } from "@/auth-fields";
import { publicApi, useApi } from "@/data";
import { useLocale } from "@/locale";
import { roomKey } from "@/search-core";
import { useSession } from "@/session";
import { color, font, tokens, TEXT_SCALING } from "@/theme";
import { Button, Chip, StateView, Txt } from "@/ui";

const istDay = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));

// Schedule visit / Request to book (docs/design/screens/tenant/Request.dc.html). Not logged in: "Log in"
// or "Continue as guest" (name, mobile, email; the mobile's code on this screen; no session kept).
export default function RequestScreen() {
  const {
    slug,
    type,
    room: roomParam,
  } = useLocalSearchParams<{ slug: string; type?: string; room?: string }>();
  const { locale, tr } = useLocale();
  const { user, withAuth, requestCode, guestRequest } = useSession();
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
  const [moveInOffset, setMoveInOffset] = useState(7);
  const [name, setName] = useState("");
  const [occupation, setOccupation] = useState("");
  const [consent, setConsent] = useState(false);
  const [now] = useState(() => Date.now()); // fixed when the screen opens
  const [asGuest, setAsGuest] = useState(false);
  const [g, setG] = useState({
    name: "",
    phone: "",
    email: "",
    code: "",
    terms: false,
    sent: false,
  });
  const [guestDone, setGuestDone] = useState<string | null>(null);

  if (guestDone) {
    return (
      <SafeAreaView style={s.screen}>
        <View style={s.pad} accessibilityLiveRegion="polite">
          <Txt weight="bold" size="h3" accessibilityRole="header">
            {tr("guest.sentTitle")}
          </Txt>
          <Txt>{tr("guest.saved", { phone: `+91 XXXXX X${guestDone}` })}</Txt>
          <Button label={tr("login")} onPress={() => router.replace("/login")} />
        </View>
      </SafeAreaView>
    );
  }
  if (!user && !asGuest) {
    return (
      <SafeAreaView style={s.screen}>
        <View style={s.pad}>
          <Txt>{tr("guest.choose")}</Txt>
          <Button label={tr("login")} onPress={() => router.push("/login")} />
          <Button label={tr("guest.continue")} kind="secondary" onPress={() => setAsGuest(true)} />
        </View>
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
  const moveIn = new Date(now + moveInOffset * 86_400_000);
  const moveInIso = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(moveIn);

  const done = () => router.replace("/bookings");

  /** Guest: first the code to the mobile, then verify + send the request (session ended at once). */
  const submitAsGuest = async (request: { visit: VisitIn } | { booking: BookingIn }) => {
    if (g.name.trim().length < 2 || g.phone.length !== 10 || !g.email.trim()) {
      return setError(errorMessage(locale, "validation_failed"));
    }
    if (!g.terms) return setError(errorMessage(locale, "terms_not_accepted"));
    setBusy(true);
    setError(null);
    const phone = `+91${g.phone}`;
    if (!g.sent) {
      const r = await requestCode(phone, locale);
      setBusy(false);
      if (r) setError(errorMessage(locale, r.code, r.retryAfter));
      else setG({ ...g, sent: true });
      return;
    }
    const send = (client: Client) =>
      "visit" in request
        ? requestVisit({ client, body: request.visit })
        : requestBooking({ client, body: request.booking });
    const r = await guestRequest(
      {
        phone,
        code: g.code,
        name: g.name.trim(),
        email: g.email.trim(),
        acceptTerms: g.terms,
        language: locale,
      },
      send,
    );
    setBusy(false);
    if (r) setError(errorMessage(locale, r.code));
    else setGuestDone(g.phone.slice(-4));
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
    if (code) setError(errorMessage(locale, code));
    else done();
  };

  const roomText = (r: (typeof bookable)[number]) =>
    `${r.sharing === 1 ? tr("sharing.single") : tr("sharing.n", { n: r.sharing })} · ${r.ac ? tr("room.ac") : tr("room.nonAc")}${r.shares_description && r.floors?.length ? ` · ${floorText(locale, r.floors)}` : ""} · ${formatPaise(r.rent_paise)}`;
  const input = [font(locale, "regular", "body"), s.input];

  return (
    <SafeAreaView style={s.screen} edges={["top", "bottom"]}>
      <ScrollView contentContainerStyle={s.pad} keyboardShouldPersistTaps="handled">
        <Txt weight="bold" size="h3" accessibilityRole="header">
          {l.name}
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
                    label={formatDate(new Date(`${d}T12:00:00+05:30`))}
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
              <TextInput
                {...TEXT_SCALING}
                value={note}
                onChangeText={setNote}
                placeholder={tr("visit.note")}
                placeholderTextColor={color["ink-muted"]}
                style={input}
                maxLength={300}
                multiline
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
            <View style={{ gap: 8 }}>
              {bookable.map((r, i) => (
                <Chip
                  key={i}
                  label={roomText(r)}
                  selected={roomIndex === i}
                  onPress={() => setRoom(i)}
                />
              ))}
            </View>
            <Txt weight="bold">{tr("filters.moveIn")}</Txt>
            <View style={[s.row, { flexWrap: "wrap" }]}>
              {[0, 3, 7, 14, 30].map((d) => (
                <Chip
                  key={d}
                  label={formatDate(new Date(now + d * 86_400_000))}
                  selected={moveInOffset === d}
                  onPress={() => setMoveInOffset(d)}
                />
              ))}
            </View>
            <Txt weight="bold">{tr("book.stay")}</Txt>
            <View style={[s.row, { flexWrap: "wrap" }]}>
              {([1, 3, 6, 12] as const).map((m) => (
                <Chip
                  key={m}
                  label={tr(`stay.${m}` as MessageKey)}
                  selected={stay === m}
                  onPress={() => setStay(m)}
                />
              ))}
            </View>
            <TextInput
              {...TEXT_SCALING}
              value={occupation}
              onChangeText={setOccupation}
              placeholder={tr("book.occupation")}
              placeholderTextColor={color["ink-muted"]}
              style={input}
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
            <MobileInput
              value={g.phone}
              onChange={(phone) => setG({ ...g, phone })}
              editable={!g.sent}
            />
            <EmailInput value={g.email} onChange={(email) => setG({ ...g, email })} />
            <TermsSwitch value={g.terms} onChange={(terms) => setG({ ...g, terms })} />
            {g.sent && (
              <>
                <Txt size="small" tone="muted">
                  {tr("login.codeSent", { phone: `+91 ${g.phone}` })}
                </Txt>
                <CodeInput value={g.code} onChange={(code) => setG({ ...g, code })} />
              </>
            )}
          </View>
        )}
        {user && !user.name && (
          <TextInput
            {...TEXT_SCALING}
            value={name}
            onChangeText={setName}
            placeholder={tr("request.yourName")}
            placeholderTextColor={color["ink-muted"]}
            style={input}
            maxLength={80}
            accessibilityLabel={tr("request.yourName")}
          />
        )}
        {error && (
          <Txt tone="danger" accessibilityRole="alert">
            {error}
          </Txt>
        )}
        <Button
          label={
            !user && !g.sent
              ? tr("login.sendOtp")
              : tab === "visit"
                ? slot
                  ? tr("visit.submit", {
                      when: `${formatDate(new Date(slot))}, ${formatTime(new Date(slot))}`,
                    })
                  : tr("visit.pickTime")
                : tr("requestToBook")
          }
          onPress={submit}
          testID="request-submit"
          disabled={
            busy || (tab === "visit" ? !slot : !chosen) || (!user && g.sent && g.code.length !== 6)
          }
        />
      </ScrollView>
    </SafeAreaView>
  );
}

const s = StyleSheet.create({
  screen: { flex: 1, backgroundColor: color.surface },
  pad: { padding: 16, gap: 12 },
  row: { flexDirection: "row", gap: 8 },
  switchRow: { flexDirection: "row", alignItems: "center", gap: 12, minHeight: 44 },
  input: {
    minHeight: 48,
    borderWidth: 1,
    borderColor: color["line-input"],
    borderRadius: tokens.radius.control,
    paddingHorizontal: 12,
    color: color.ink,
  },
  summary: {
    backgroundColor: color["surface-subtle"],
    borderRadius: tokens.radius.control,
    padding: 12,
    gap: 4,
  },
  guest: {
    borderWidth: 1,
    borderColor: color.line,
    borderRadius: tokens.radius.control,
    padding: 12,
    gap: 10,
  },
});
