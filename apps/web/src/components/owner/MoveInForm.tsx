"use client";

import {
  noticeLanguage,
  errorMessage,
  formatPaise,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useId, useState, useTransition } from "react";
import { moveInAction, startConsentAction, verifyConsentAction } from "@/app/owner/actions";
import { FileUpload } from "@/components/owner/FileUpload";
import { Select } from "@/components/ui/Select";
import { Alert, PrefixedInput, btn, input } from "@/components/owner/ui";

export type BedOption = { bedId: string; label: string; rentPaise: number; depositPaise: number };
export type BookingOption = {
  bookingId: string;
  bedId: string;
  bedLabel: string;
  firstName: string;
  fullName: string;
  occupation: string | null;
  employer: string | null;
  rentPaise: number;
  /** The deposit agreed on the booking; null falls back to the room's deposit. */
  depositPaise: number | null;
};

/**
 * Move-in: the resident's details (masked ID only), rent and deposit. Consent never blocks it (Srini, 17 Dec 2026):
 * "Consent given on paper" with a photo of the signed form, a code to the resident's own phone (only while SMS is on),
 * or neither, and the resident agrees on their app invite link later.
 */
export function MoveInForm({
  locale,
  propertyId,
  gender,
  beds,
  bookings,
  initialBed,
  smsConsent,
}: {
  locale: Locale;
  propertyId: string;
  gender: "boys" | "girls" | "coed";
  beds: BedOption[];
  bookings: BookingOption[];
  initialBed?: string;
  /** SMS is on (MOBILE_LOGIN_ENABLED): the consent code can be sent. */
  smsConsent: boolean;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const id = useId();
  const [booking, setBooking] = useState<string>("");
  const chosenBooking = bookings.find((b) => b.bookingId === booking);
  const [bed, setBed] = useState(
    initialBed && beds.some((b) => b.bedId === initialBed) ? initialBed : (beds[0]?.bedId ?? ""),
  );
  const bedOpt = beds.find((b) => b.bedId === (chosenBooking?.bedId ?? bed));
  const [phone, setPhone] = useState("");
  const [lang, setLang] = useState<"en" | "te" | "hi">(noticeLanguage(locale));
  const [challenge, setChallenge] = useState<string | null>(null);
  const [code, setCode] = useState("");
  const [verified, setVerified] = useState(false);
  const [paper, setPaper] = useState(false);
  const [paperUpload, setPaperUpload] = useState<string | null>(null);
  const [f, setF] = useState({
    full_name: "",
    gender: gender === "girls" ? "female" : gender === "boys" ? "male" : "female",
    id_type: "aadhaar",
    id_masked: "",
    permanent_address: "",
    occupation: "",
    employer_or_institute: "",
    emergency_contact_name: "",
    emergency_contact_phone: "",
  });
  const [rent, setRent] = useState("");
  // Prefilled with the room's deposit (or the booking's), so "Deposit received now" never records ₹0 by accident.
  const rupees = (paise: number | null | undefined) => (paise == null ? "" : String(paise / 100));
  const [deposit, setDeposit] = useState(rupees(bedOpt?.depositPaise));
  const [paid, setPaid] = useState(false);
  const [method, setMethod] = useState<"upi" | "cash" | "bank" | "card">("upi");
  const [ref, setRef] = useState("");
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const e164 = `+91${phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "")}`;
  const phoneOk = /^\+91[6-9]\d{9}$/.test(e164);
  const set = (k: keyof typeof f) => (e: { target: { value: string } }) =>
    setF({ ...f, [k]: e.target.value });

  const pickBooking = (bid: string) => {
    setBooking(bid);
    const b = bookings.find((x) => x.bookingId === bid);
    if (b) {
      setF({
        ...f,
        full_name: b.fullName,
        occupation: b.occupation ?? "",
        employer_or_institute: b.employer ?? "",
      });
      setRent(String(b.rentPaise / 100));
      setDeposit(rupees(b.depositPaise ?? beds.find((x) => x.bedId === b.bedId)?.depositPaise));
    } else setDeposit(rupees(beds.find((x) => x.bedId === bed)?.depositPaise));
  };
  const pickBed = (bid: string) => {
    setBed(bid);
    setDeposit(rupees(beds.find((x) => x.bedId === bid)?.depositPaise));
  };

  const sendCode = () =>
    start(async () => {
      setMsg(null);
      const r = await startConsentAction(propertyId, e164, lang);
      if (r.ok) {
        setChallenge(r.challengeId);
        setVerified(false);
      } else setMsg({ ok: false, text: errorMessage(locale, r.code) });
    });
  const verify = (digits = code) =>
    start(async () => {
      if (!challenge) return;
      const r = await verifyConsentAction(challenge, digits);
      if (r.ok) setVerified(true);
      else setMsg({ ok: false, text: errorMessage(locale, r.code) });
    });
  const submit = () =>
    start(async () => {
      setMsg(null);
      const onPaper = paper && !verified;
      if (onPaper && !paperUpload) {
        setMsg({ ok: false, text: tr("oc.mi.paperNeeded") });
        return;
      }
      const target = chosenBooking?.bedId ?? bed;
      const depositPaise = deposit === "" ? 0 : Math.round(Number(deposit) * 100);
      const r = await moveInAction({
        bed_id: target,
        booking_id: chosenBooking?.bookingId ?? null,
        consent_challenge_id: verified ? challenge : null,
        consent_upload_id: onPaper ? paperUpload : null,
        language: lang,
        resident: {
          ...f,
          id_type: f.id_type as "aadhaar" | "passport" | "voter_id" | "driving_licence" | "pan",
          gender: f.gender as "female" | "male" | "other",
          phone: e164,
          occupation: f.occupation || null,
          employer_or_institute: f.employer_or_institute || null,
          consent_given: verified || onPaper,
        },
        rent_paise: rent ? Math.round(Number(rent) * 100) : null,
        deposit_paise: depositPaise,
        deposit_paid: paid && depositPaise > 0,
        deposit_method: paid ? method : null,
        deposit_ref: ref || null,
      });
      if (r.ok) {
        router.push(`/owner/residents?stay=${r.data}`);
      } else setMsg({ ok: false, text: errorMessage(locale, r.code) });
    });

  const field = (
    k: keyof typeof f,
    label: string,
    opts: { help?: string; type?: string; required?: boolean } = {},
  ) => (
    <label className="flex flex-col gap-1">
      <span className="font-medium">{label}</span>
      <input
        value={f[k]}
        onChange={set(k)}
        required={opts.required ?? true}
        type={opts.type ?? "text"}
        className={input}
        aria-describedby={opts.help ? `${id}-${k}` : undefined}
      />
      {opts.help && (
        <span id={`${id}-${k}`} className="text-small text-ink-muted">
          {opts.help}
        </span>
      )}
    </label>
  );

  if (beds.length === 0 && bookings.length === 0)
    return <Alert tone="warn">{tr("oc.mi.noBeds")}</Alert>;

  return (
    <form
      className="flex max-w-[47.5rem] flex-col gap-6"
      onSubmit={(e) => {
        e.preventDefault();
        submit();
      }}
    >
      <fieldset className="flex flex-col gap-3 rounded-panel bg-surface-subtle p-4 sm:p-6">
        {bookings.length > 0 && (
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("oc.mi.fromBooking")}</span>
            <Select
              value={booking}
              onChange={pickBooking}
              className={input}
              locale={locale}
              label={tr("oc.mi.fromBooking")}
              options={[
                { value: "", label: tr("oc.mi.walkIn") },
                ...bookings.map((b) => ({
                  value: b.bookingId,
                  label: `${b.firstName} · ${b.bedLabel}`,
                })),
              ]}
            />
          </label>
        )}
        {!chosenBooking && (
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("oc.mi.bed")}</span>
            <Select
              value={bed}
              onChange={pickBed}
              className={input}
              locale={locale}
              label={tr("oc.mi.bed")}
              options={beds.map((b) => ({
                value: b.bedId,
                label: `${b.label} · ${formatPaise(b.rentPaise)}`,
              }))}
            />
          </label>
        )}
      </fieldset>

      <fieldset className="flex flex-col gap-3 rounded-panel bg-surface-subtle p-4 sm:p-6">
        <legend className="px-1 type-h3">{tr("oc.mi.step1")}</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-[1fr_12.5rem]">
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("login.phone")}</span>
            <PrefixedInput
              prefix="+91"
              value={phone}
              onChange={(e) => setPhone(e.target.value.replace(/[^\d ]/g, ""))}
              inputMode="tel"
              required
              disabled={verified}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("oc.mi.language")}</span>
            <Select
              value={lang}
              onChange={(v) => setLang(v as "en" | "te" | "hi")}
              className={input}
              disabled={verified}
              locale={locale}
              label={tr("oc.mi.language")}
              options={[
                { value: "te", label: "తెలుగు" },
                { value: "en", label: "English" },
                { value: "hi", label: "हिन्दी" },
              ]}
            />
          </label>
        </div>
        {!verified && (
          <div className="flex flex-col gap-2">
            <label className="flex min-h-11 items-center gap-2 font-medium">
              <input
                type="checkbox"
                className="size-5 accent-ink"
                checked={paper}
                onChange={(e) => setPaper(e.target.checked)}
                data-testid="consent-paper"
              />
              {tr("oc.mi.paper")}
            </label>
            {paper ? (
              <>
                <p className="text-small text-ink-muted">{tr("oc.mi.paperHelp")}</p>
                <FileUpload
                  purpose="consent_form"
                  propertyId={propertyId}
                  accept="image/jpeg,image/png,application/pdf"
                  label={tr("oc.mi.paperPhoto")}
                  locale={locale}
                  onUploaded={(uploadId) => setPaperUpload(uploadId)}
                />
              </>
            ) : (
              <Alert>{tr("oc.mi.inviteNote")}</Alert>
            )}
          </div>
        )}
        {smsConsent && !paper && (
          <>
            {!verified && <span className="text-small text-ink-muted">{tr("oc.mi.orCode")}</span>}
            {!verified && (
              <button
                type="button"
                disabled={!phoneOk || pending}
                onClick={sendCode}
                className={btn.secondary}
              >
                {tr("oc.mi.sendCode")}
              </button>
            )}
            {challenge && !verified && (
              <>
                <Alert>{tr("oc.mi.codeSent", { phone: e164 })}</Alert>
                <div className="flex flex-wrap items-end gap-2">
                  <label className="flex flex-col gap-1">
                    <span className="font-medium">{tr("oc.mi.code")}</span>
                    <input
                      value={code}
                      onChange={(e) => {
                        const digits = e.target.value.replace(/\D/g, "").slice(0, 6);
                        setCode(digits);
                        if (digits.length === 6 && digits !== code && !pending) verify(digits); // six digits send it
                      }}
                      inputMode="numeric"
                      autoComplete="one-time-code"
                      className={`${input} w-40 tracking-[0.3em]`}
                    />
                  </label>
                  <button
                    type="button"
                    disabled={code.length !== 6 || pending}
                    onClick={() => verify()}
                    className={btn.primary}
                  >
                    {tr("oc.mi.verify")}
                  </button>
                </div>
              </>
            )}
          </>
        )}
        {verified && <Alert tone="ok">{tr("oc.mi.verified")}</Alert>}
      </fieldset>

      <fieldset className="flex flex-col gap-3 rounded-panel bg-surface-subtle p-4 sm:p-6">
        <legend className="px-1 type-h3">{tr("oc.mi.step2")}</legend>
        {field("full_name", tr("oc.mi.name"))}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("oc.mi.gender")}</span>
            <Select
              value={f.gender}
              onChange={(v) => setF({ ...f, gender: v })}
              className={input}
              locale={locale}
              label={tr("oc.mi.gender")}
              options={(["female", "male", "other"] as const).map((g) => ({
                value: g,
                label: tr(`sex.${g}`),
              }))}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("oc.mi.idType")}</span>
            <Select
              value={f.id_type}
              onChange={(v) => setF({ ...f, id_type: v })}
              className={input}
              locale={locale}
              label={tr("oc.mi.idType")}
              options={[
                { value: "aadhaar", label: tr("id.aadhaar") },
                ...(["passport", "voter_id", "driving_licence", "pan"] as const).map((k) => ({
                  value: k,
                  label: tr(`doc.${k}`),
                })),
              ]}
            />
          </label>
        </div>
        {field("id_masked", tr("oc.mi.idMasked"), { help: tr("oc.mi.idMaskedHelp") })}
        {field("permanent_address", tr("oc.mi.address"))}
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          {field("occupation", tr("book.occupation"), { required: false })}
          {field("employer_or_institute", tr("book.employer"), { required: false })}
          {field("emergency_contact_name", tr("oc.mi.emergencyName"))}
          {field("emergency_contact_phone", tr("oc.mi.emergencyPhone"), { type: "tel" })}
        </div>
      </fieldset>

      <fieldset className="flex flex-col gap-3 rounded-panel bg-surface-subtle p-4 sm:p-6">
        <legend className="px-1 type-h3">{tr("oc.mi.step3")}</legend>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("oc.mi.rent")}</span>
            <input
              inputMode="numeric"
              value={rent}
              placeholder={bedOpt ? String(bedOpt.rentPaise / 100) : ""}
              onChange={(e) => setRent(e.target.value.replace(/\D/g, ""))}
              className={input}
            />
          </label>
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("oc.mi.deposit")}</span>
            <input
              inputMode="numeric"
              value={deposit}
              required={paid}
              onChange={(e) => setDeposit(e.target.value.replace(/\D/g, ""))}
              className={input}
            />
          </label>
        </div>
        <label className="flex min-h-11 items-center gap-2">
          <input
            type="checkbox"
            className="size-5 accent-ink"
            checked={paid}
            onChange={(e) => setPaid(e.target.checked)}
          />
          {tr("oc.mi.depositPaid")}
        </label>
        {paid && (
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="flex flex-col gap-1">
              <span className="font-medium">{tr("oc.mi.method")}</span>
              <Select
                value={method}
                onChange={(v) => setMethod(v as typeof method)}
                className={input}
                locale={locale}
                label={tr("oc.mi.method")}
                options={(["upi", "cash", "bank", "card"] as const).map((m) => ({
                  value: m,
                  label: tr(`method.${m}`),
                }))}
              />
            </label>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{tr("oc.mi.ref")}</span>
              <input
                value={ref}
                maxLength={80}
                onChange={(e) => setRef(e.target.value)}
                className={input}
              />
            </label>
          </div>
        )}
      </fieldset>
      {msg && <Alert tone={msg.ok ? "ok" : "error"}>{msg.text}</Alert>}
      <button type="submit" disabled={pending} className={btn.primary}>
        {tr("oc.mi.submit")}
      </button>
    </form>
  );
}
