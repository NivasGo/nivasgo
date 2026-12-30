import {
  completeUpload,
  createUpload,
  moveIn,
  ownerRequests,
  propertyBedMap,
  startMoveInConsent,
  verifyMoveInConsent,
} from "@nivasgo/api-client";
import {
  localeNames,
  noticeLanguage,
  errorMessage,
  formatPaise,
  type MessageKey,
} from "@nivasgo/i18n";
import * as ImagePicker from "expo-image-picker";
import { router, useLocalSearchParams } from "expo-router";
import { useEffect, useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { rupeesToPaise } from "@/money";
import { canSeeResidents, useOwner } from "@/owner";
import { Field, Note, Screen, useScreenStyles } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, StateView, Txt } from "@/ui";

const GENDERS = ["female", "male", "other"] as const;
const IDS = ["aadhaar", "passport", "voter_id", "driving_licence", "pan"] as const;
const METHODS = ["cash", "upi", "bank", "card"] as const;

type BedOption = { bedId: string; label: string; rentPaise: number; depositPaise: number };
type BookingOption = {
  id: string;
  ref: string;
  bedId: string;
  bedLabel: string;
  firstName: string;
  fullName: string;
  phone: string;
  occupation: string | null;
  employer: string | null;
  rentPaise: number;
  depositPaise: number | null;
};
const rupees = (paise: number | null | undefined) => (paise == null ? "" : String(paise / 100));
const PHONE_OK = /^\+91[6-9]\d{9}$/; // same check as the web form
const MASKED = /^X{4}-X{4}-\d{4}$|^[A-Z0-9-]{4,20}$/;

/**
 * Move-in, same rules as the web console (/owner/move-in). Opened from a Confirmed (paid) booking (`bookingId`:
 * bed, rent, deposit, name, phone and work are prefilled) or as a walk-in on an Available bed (`bedId`).
 * Owners and wardens only. The resident's details, with only a masked ID (never a full Aadhaar number), and the deposit.
 * Consent never blocks it (Srini, 17 Dec 2026): "Consent given on paper" with a photo of the signed form, a code to the
 * resident's own phone (only while SMS is on), or neither, and they agree on their app invite link later. Needs the
 * network.
 */
export default function MoveIn() {
  const s = useScreenStyles();
  // `deposit` (rupees): the room's deposit from the bed map, prefilled so a received deposit is never ₹0.
  const { bedId: paramBed, bookingId: paramBooking } = useLocalSearchParams<{
    bedId?: string;
    bookingId?: string;
    deposit?: string;
  }>();
  const { locale, tr } = useLocale();
  const { withAuth, mobileLogin } = useSession();
  const { property, role } = useOwner();
  const [beds, setBeds] = useState<BedOption[] | null>(null);
  const [bookings, setBookings] = useState<BookingOption[]>([]);
  const [bookingId, setBookingId] = useState<string | null>(null);
  const [bedId, setBedId] = useState<string>("");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [lang, setLang] = useState<"en" | "te" | "hi">(noticeLanguage(locale));
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [paper, setPaper] = useState(false);
  const [form, setForm] = useState<ImagePicker.ImagePickerAsset | null>(null);
  const [f, setF] = useState({
    name: "",
    gender: (property?.gender_policy === "boys" ? "male" : "female") as (typeof GENDERS)[number],
    idType: "aadhaar" as (typeof IDS)[number],
    idMasked: "",
    address: "",
    occupation: "",
    employer: "",
    emergencyName: "",
    emergencyPhone: "",
    rent: "",
    deposit: "",
    paid: false, // no money recorded unless the owner ticks "Deposit received now"
    method: "upi" as (typeof METHODS)[number],
    ref: "",
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const e164 = (raw: string) => `+91${raw.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "")}`;
  const fail = (r: { error?: unknown } | null) =>
    setError(
      errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
    );

  const chosen = bookings.find((b) => b.id === bookingId);
  const bedOpt = beds?.find((b) => b.bedId === (chosen?.bedId ?? bedId));

  const pickBed = (b: BedOption) => {
    setBookingId(null);
    setBedId(b.bedId);
    setF((x) => ({ ...x, rent: "", deposit: rupees(b.depositPaise) }));
  };
  const pickBooking = (b: BookingOption, all: BedOption[] | null = beds) => {
    setBookingId(b.id);
    setBedId(b.bedId);
    // A held bed is not in the Available list; its room deposit is not known, so the booking's is used.
    const room = all?.find((x) => x.bedId === b.bedId);
    setF((x) => ({
      ...x,
      name: b.fullName,
      occupation: b.occupation ?? "",
      employer: b.employer ?? "",
      rent: rupees(b.rentPaise),
      deposit: rupees(b.depositPaise ?? room?.depositPaise),
    }));
    if (b.phone) setPhone(b.phone);
    setChallenge(null);
    setVerified(false);
  };

  // The Available beds (with the room's rent and deposit) and this property's Confirmed bookings, like the web page.
  useEffect(() => {
    if (!property || !canSeeResidents(role)) return;
    let alive = true;
    void (async () => {
      const [m, q] = await Promise.all([
        withAuth((c) => propertyBedMap({ client: c, path: { property_id: property.id } })),
        withAuth((c) =>
          ownerRequests({
            client: c,
            query: { state: "open", property_id: property.id, limit: 100 },
          }),
        ),
      ]);
      if (!alive) return;
      if (!m?.data)
        return setLoadError((m?.error as { code?: string } | undefined)?.code ?? "network_error");
      const list: BedOption[] = [];
      for (const room of m.data.rooms)
        for (const b of room.beds)
          if (b.status === "available")
            list.push({
              bedId: b.bed_id,
              label: tr("oc.room", { label: `${room.label} ${b.label}` }),
              rentPaise: room.monthly_rent_paise,
              depositPaise: room.deposit_paise,
            });
      const bk: BookingOption[] = (q?.data?.items ?? [])
        .filter((r) => r.kind === "booking" && r.status === "confirmed" && r.bed_id)
        .map((r) => ({
          id: r.id,
          ref: r.ref,
          bedId: r.bed_id ?? "",
          bedLabel: r.bed ? tr("oc.room", { label: `${r.bed.room_label} ${r.bed.bed_label}` }) : "",
          firstName: r.tenant_first_name,
          fullName: r.tenant_full_name ?? r.tenant_first_name,
          phone: (r.tenant_phone ?? "").replace(/\D/g, "").slice(-10),
          occupation: r.occupation,
          employer: r.employer_or_institute,
          rentPaise: r.rent_paise ?? 0,
          depositPaise: r.deposit_paise ?? null,
        }));
      setBeds(list);
      setBookings(bk);
      const fromBed = paramBed ? bk.find((b) => b.bedId === paramBed) : undefined;
      const pick = bk.find((b) => b.id === paramBooking) ?? fromBed;
      if (pick) pickBooking(pick, list);
      else {
        const first = paramBed ? list.find((b) => b.bedId === paramBed) : list[0];
        if (first) pickBed(first);
      }
    })();
    return () => {
      alive = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [property, role, withAuth, paramBed, paramBooking]);

  const sendCode = async () => {
    if (!property) return;
    setBusy(true);
    setError(null);
    const r = await withAuth((client) =>
      startMoveInConsent({
        client,
        body: { property_id: property.id, phone: e164(phone), language: lang },
      }),
    );
    setBusy(false);
    if (r?.data) setChallenge(r.data.challenge_id);
    else fail(r);
  };

  const verify = async () => {
    if (!challenge) return;
    setBusy(true);
    const r = await withAuth((client) =>
      verifyMoveInConsent({
        client,
        path: { challenge_id: challenge },
        body: { code: code.trim() },
      }),
    );
    setBusy(false);
    if (r?.data?.verified) {
      setVerified(true);
      setError(null);
    } else fail(r);
  };

  const pickForm = async () => {
    const r = await ImagePicker.launchImageLibraryAsync({
      mediaTypes: ["images"],
      quality: 0.7,
      exif: false,
    });
    if (!r.canceled && r.assets[0]) setForm(r.assets[0]);
  };

  /** The signed form: presigned PUT straight to private storage (purpose consent_form), then the API checks it. */
  const uploadForm = async (asset: ImagePicker.ImagePickerAsset): Promise<string | null> => {
    if (!property) return null;
    const blob = await fetch(asset.uri)
      .then((res) => res.blob())
      .catch(() => null);
    if (!blob) return null;
    const ticket = await withAuth((client) =>
      createUpload({
        client,
        body: {
          purpose: "consent_form",
          property_id: property.id,
          content_type: asset.mimeType ?? "image/jpeg",
          size_bytes: blob.size,
        },
      }),
    );
    if (!ticket?.data) return null;
    const put = await fetch(ticket.data.url, {
      method: "PUT",
      body: blob,
      headers: ticket.data.headers,
    }).catch(() => null);
    if (!put?.ok) return null;
    const done = await withAuth((client) =>
      completeUpload({ client, path: { upload_id: ticket.data.upload_id }, body: {} }),
    );
    return done?.data ? ticket.data.upload_id : null;
  };

  const submit = async () => {
    const deposit = f.deposit ? rupeesToPaise(f.deposit) : 0;
    if (
      deposit === null ||
      !(chosen?.bedId ?? bedId) ||
      !f.name.trim() ||
      !f.address.trim() ||
      !f.emergencyName.trim() ||
      !PHONE_OK.test(e164(phone)) ||
      !PHONE_OK.test(e164(f.emergencyPhone)) ||
      (f.rent && rupeesToPaise(f.rent) === null) ||
      (f.paid && !f.deposit) || // "Deposit received now" needs the amount received
      !MASKED.test(f.idMasked.trim().toUpperCase())
    )
      return setError(errorMessage(locale, "validation_failed"));
    const onPaper = paper && !verified;
    if (onPaper && !form) return setError(tr("oc.mi.paperNeeded"));
    setBusy(true);
    setError(null);
    let formId: string | null = null;
    if (onPaper && form) {
      formId = await uploadForm(form);
      if (!formId) {
        setBusy(false);
        return setError(errorMessage(locale, "generic"));
      }
    }
    const r = await withAuth((client) =>
      moveIn({
        client,
        body: {
          bed_id: chosen?.bedId ?? bedId,
          booking_id: chosen?.id ?? null,
          rent_paise: f.rent ? rupeesToPaise(f.rent) : null,
          consent_challenge_id: verified ? challenge : null,
          consent_upload_id: formId,
          language: lang,
          resident: {
            full_name: f.name.trim(),
            phone: e164(phone),
            gender: f.gender,
            id_type: f.idType,
            id_masked: f.idMasked.trim().toUpperCase(),
            permanent_address: f.address.trim(),
            occupation: f.occupation.trim() || null,
            employer_or_institute: f.employer.trim() || null,
            emergency_contact_name: f.emergencyName.trim(),
            emergency_contact_phone: e164(f.emergencyPhone),
            consent_given: verified || onPaper,
          },
          ...(deposit ? { deposit_paise: deposit } : {}),
          deposit_paid: f.paid,
          deposit_method: f.paid ? f.method : null,
          deposit_ref: f.ref.trim() || null,
        },
      }),
    );
    setBusy(false);
    if (r?.data) {
      router.replace(`/owner/resident/${r.data.id}`);
    } else fail(r);
  };

  if (!canSeeResidents(role))
    return (
      <Screen title={tr("oc.action.moveIn")} back>
        {null}
      </Screen>
    );
  if (loadError)
    return (
      <Screen title={tr("oc.action.moveIn")} back>
        <StateView state="error" message={errorMessage(locale, loadError)} />
      </Screen>
    );
  if (!beds)
    return (
      <Screen title={tr("oc.action.moveIn")} back>
        <StateView state="loading" />
      </Screen>
    );
  if (beds.length === 0 && bookings.length === 0)
    return (
      <Screen title={tr("oc.action.moveIn")} back>
        <Note>{tr("oc.mi.noBeds")}</Note>
      </Screen>
    );

  return (
    <Screen title={tr("oc.action.moveIn")} back>
      <View style={s.panel}>
        <Txt weight="semibold">{tr("oc.mi.fromBooking")}</Txt>
        <View style={s.rowWrap}>
          <Chip
            label={tr("oc.mi.walkIn")}
            selected={!chosen}
            onPress={() => beds[0] && pickBed(beds.find((b) => b.bedId === bedId) ?? beds[0])}
          />
          {bookings.map((b) => (
            <Chip
              key={b.id}
              label={`${b.firstName} · ${b.bedLabel}`}
              selected={chosen?.id === b.id}
              onPress={() => pickBooking(b)}
            />
          ))}
        </View>
        {chosen ? (
          <Txt size="small" tone="muted">
            {chosen.ref} · {chosen.bedLabel} · {formatPaise(chosen.rentPaise)}
          </Txt>
        ) : (
          <>
            <Txt size="small" weight="medium" tone="secondary">
              {tr("oc.mi.bed")}
            </Txt>
            <View style={s.rowWrap}>
              {beds.map((b) => (
                <Chip
                  key={b.bedId}
                  label={`${b.label} · ${formatPaise(b.rentPaise)}`}
                  selected={bedId === b.bedId}
                  onPress={() => pickBed(b)}
                />
              ))}
            </View>
          </>
        )}
      </View>
      <View style={s.panel}>
        <Txt weight="semibold">{tr("oc.mi.step1")}</Txt>
        <Field
          label={tr("oc.col.phone")}
          value={phone}
          onChange={setPhone}
          keyboardType="phone-pad"
          maxLength={14}
        />
        <Txt size="small" weight="medium" tone="secondary">
          {tr("oc.mi.language")}
        </Txt>
        <View style={s.rowWrap}>
          {(["en", "te", "hi"] as const).map((l) => (
            <Chip key={l} label={localeNames[l]} selected={lang === l} onPress={() => setLang(l)} />
          ))}
        </View>
        {!verified && (
          <>
            <Chip
              label={tr("oc.mi.paper")}
              selected={paper}
              onPress={() => setPaper(!paper)}
              testID="consent-paper"
            />
            {paper ? (
              <>
                <Txt size="small" tone="muted">
                  {tr("oc.mi.paperHelp")}
                </Txt>
                <Button
                  label={form ? `✓ ${tr("oc.res.uploaded")}` : tr("oc.mi.paperPhoto")}
                  kind="secondary"
                  onPress={() => void pickForm()}
                  disabled={busy}
                />
              </>
            ) : (
              <Note>{tr("oc.mi.inviteNote")}</Note>
            )}
          </>
        )}
        {mobileLogin && !paper && !challenge && (
          <>
            <Txt size="small" tone="muted">
              {tr("oc.mi.orCode")}
            </Txt>
            <Button
              label={tr("oc.mi.sendCode")}
              kind="secondary"
              onPress={() => void sendCode()}
              disabled={busy}
            />
          </>
        )}
        {mobileLogin && !paper && challenge && !verified && (
          <>
            <Txt size="small" tone="muted">
              {tr("oc.mi.codeSent")}
            </Txt>
            <Field
              label={tr("oc.mi.code")}
              value={code}
              onChange={setCode}
              keyboardType="number-pad"
              maxLength={6}
            />
            <Button label={tr("oc.mi.verify")} onPress={() => void verify()} disabled={busy} />
          </>
        )}
        {verified && <Txt tone="primary">{tr("oc.mi.verified")}</Txt>}
      </View>

      <>
        <View style={s.panel}>
          <Txt weight="semibold">{tr("oc.mi.step2")}</Txt>
          <Field
            label={tr("oc.mi.name")}
            value={f.name}
            onChange={(v) => set("name", v)}
            maxLength={120}
          />
          <Txt size="small" weight="medium" tone="secondary">
            {tr("oc.mi.gender")}
          </Txt>
          <View style={s.rowWrap}>
            {GENDERS.map((g) => (
              <Chip
                key={g}
                label={tr(`sex.${g}`)}
                selected={f.gender === g}
                onPress={() => set("gender", g)}
              />
            ))}
          </View>
          <Txt size="small" weight="medium" tone="secondary">
            {tr("oc.mi.idType")}
          </Txt>
          <View style={s.rowWrap}>
            {IDS.map((k) => (
              <Chip
                key={k}
                label={tr(`doc.${k === "aadhaar" ? "aadhaar_masked" : k}` as MessageKey)}
                selected={f.idType === k}
                onPress={() => set("idType", k)}
              />
            ))}
          </View>
          <Field
            label={tr("oc.mi.idMasked")}
            value={f.idMasked}
            onChange={(v) => set("idMasked", v)}
            help={tr("oc.mi.idMaskedHelp")}
            maxLength={20}
          />
          <Field
            label={tr("oc.mi.address")}
            value={f.address}
            onChange={(v) => set("address", v)}
            multiline
          />
          <Field
            label={tr("oc.res.work")}
            value={f.occupation}
            onChange={(v) => set("occupation", v)}
          />
          <Field
            label={tr("app.employer")}
            value={f.employer}
            onChange={(v) => set("employer", v)}
          />
          <Field
            label={tr("oc.mi.emergencyName")}
            value={f.emergencyName}
            onChange={(v) => set("emergencyName", v)}
          />
          <Field
            label={tr("oc.mi.emergencyPhone")}
            value={f.emergencyPhone}
            onChange={(v) => set("emergencyPhone", v)}
            keyboardType="phone-pad"
            maxLength={14}
          />
        </View>
        <View style={s.panel}>
          <Txt weight="semibold">{tr("oc.mi.step3")}</Txt>
          <Field
            label={tr("oc.mi.rent")}
            value={f.rent}
            onChange={(v) => set("rent", v)}
            keyboardType="decimal-pad"
            placeholder={bedOpt ? String(bedOpt.rentPaise / 100) : ""}
          />
          <Field
            label={tr("oc.mi.deposit")}
            value={f.deposit}
            onChange={(v) => set("deposit", v)}
            keyboardType="decimal-pad"
            help={tr("app.depositHelp")}
          />
          <Chip
            label={tr("oc.mi.depositPaid")}
            selected={f.paid}
            onPress={() => set("paid", !f.paid)}
          />
          {f.paid && (
            <View style={s.rowWrap}>
              {METHODS.map((m) => (
                <Chip
                  key={m}
                  label={tr(`method.${m}`)}
                  selected={f.method === m}
                  onPress={() => set("method", m)}
                />
              ))}
            </View>
          )}
          {f.paid && (
            <Field
              label={tr("oc.mi.ref")}
              value={f.ref}
              onChange={(v) => set("ref", v)}
              maxLength={80}
            />
          )}
        </View>
        <Button label={tr("oc.mi.submit")} onPress={() => void submit()} disabled={busy} />
      </>
      {error && <Note tone="danger">{error}</Note>}
    </Screen>
  );
}
