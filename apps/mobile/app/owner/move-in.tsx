import { moveIn, startMoveInConsent, verifyMoveInConsent } from "@nivasgo/api-client";
import { apiLanguage, errorMessage, type MessageKey } from "@nivasgo/i18n";
import { router, useLocalSearchParams } from "expo-router";
import { useState } from "react";
import { View } from "react-native";
import { useLocale } from "@/locale";
import { rupeesToPaise } from "@/money";
import { useOwner } from "@/owner";
import { Field, Note, Screen, s } from "@/screen";
import { useSession } from "@/session";
import { Button, Chip, Txt } from "@/ui";

const GENDERS = ["female", "male", "other"] as const;
const IDS = ["aadhaar", "passport", "voter_id", "driving_licence", "pan"] as const;
const METHODS = ["cash", "upi", "bank"] as const;
const MASKED = /^X{4}-X{4}-\d{4}$|^[A-Z0-9-]{4,20}$/;

/**
 * Move-in (ADR 0018): a code goes to the resident's own phone and they read it out (consent); then their
 * details, with only a masked ID (never a full Aadhaar number), and the deposit. Needs the network: the
 * consent code is checked live.
 */
export default function MoveIn() {
  // `deposit` (rupees): the room's deposit from the bed map, prefilled so a received deposit is never ₹0.
  const { bedId, deposit: roomDeposit } = useLocalSearchParams<{
    bedId: string;
    deposit?: string;
  }>();
  const { locale, tr } = useLocale();
  const { withAuth } = useSession();
  const { property } = useOwner();
  const [phone, setPhone] = useState("");
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [f, setF] = useState({
    name: "",
    gender: "female" as (typeof GENDERS)[number],
    idType: "aadhaar" as (typeof IDS)[number],
    idMasked: "",
    address: "",
    occupation: "",
    employer: "",
    emergencyName: "",
    emergencyPhone: "",
    deposit: roomDeposit ?? "",
    paid: true,
    method: "upi" as (typeof METHODS)[number],
  });
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (k: keyof typeof f, v: unknown) => setF((x) => ({ ...x, [k]: v }));
  const e164 = (raw: string) => `+91${raw.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "")}`;
  const fail = (r: { error?: unknown } | null) =>
    setError(
      errorMessage(locale, (r?.error as { code?: string } | undefined)?.code ?? "network_error"),
    );

  const sendCode = async () => {
    if (!property) return;
    setBusy(true);
    setError(null);
    const r = await withAuth((client) =>
      startMoveInConsent({
        client,
        body: { property_id: property.id, phone: e164(phone), language: apiLanguage(locale) },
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

  const submit = async () => {
    const deposit = f.deposit ? rupeesToPaise(f.deposit) : 0;
    if (
      deposit === null ||
      (f.paid && !f.deposit) || // "Deposit received now" needs the amount received
      !MASKED.test(f.idMasked.trim().toUpperCase())
    )
      return setError(errorMessage(locale, "validation_failed"));
    setBusy(true);
    setError(null);
    const r = await withAuth((client) =>
      moveIn({
        client,
        body: {
          bed_id: bedId,
          consent_challenge_id: challenge,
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
            consent_given: true,
          },
          ...(deposit ? { deposit_paise: deposit } : {}),
          deposit_paid: f.paid,
          deposit_method: f.paid ? f.method : null,
        },
      }),
    );
    setBusy(false);
    if (r?.data) {
      router.replace(`/owner/resident/${r.data.id}`);
    } else fail(r);
  };

  return (
    <Screen title={tr("oc.action.moveIn")}>
      <View style={s.panel}>
        <Txt weight="semibold">{tr("oc.mi.step1")}</Txt>
        <Field
          label={tr("oc.col.phone")}
          value={phone}
          onChange={setPhone}
          keyboardType="phone-pad"
          maxLength={14}
        />
        {!challenge && (
          <Button label={tr("oc.mi.sendCode")} onPress={() => void sendCode()} disabled={busy} />
        )}
        {challenge && !verified && (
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

      {verified && (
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
          </View>
          <Button label={tr("oc.mi.submit")} onPress={() => void submit()} disabled={busy} />
        </>
      )}
      {error && <Note tone="danger">{error}</Note>}
    </Screen>
  );
}
