"use client";

import type { BookingIn, RoomType, VisitIn } from "@nivasgo/api-client";
import {
  bookingRequestError,
  errorMessage,
  formatDate,
  formatPaise,
  formatTime,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useEffect, useId, useMemo, useState, useTransition } from "react";
import {
  sendBookingRequest,
  sendRescheduleRequest,
  sendVisitRequest,
} from "@/app/listing/[slug]/request/actions";
import { guestRequestAction } from "@/app/login/actions";
import { useTurnstile } from "@/components/Turnstile";
import {
  GuestCheckEmail,
  GuestChoice,
  GuestDetails,
  emptyGuest,
  type Guest,
} from "@/components/auth/GuestDetails";
import { ResendLink } from "@/components/auth/VerifyEmailBanner";
import { FieldError, TermsField } from "@/components/auth/fields";
import { Select } from "@/components/ui/Select";
import { roomTypeText } from "@/components/room-text";
import { MoveInPicker } from "@/components/MoveInPicker";

type Props = {
  locale: Locale;
  propertyId: string;
  initialTab: "visit" | "book";
  /** A girls / women property: the tenant confirms before a visit or booking request is sent. */
  womenOnly?: boolean;
  slots: string[];
  videoVisits: boolean;
  rooms: RoomType[];
  bookingAmountPaise: number;
  respondHours: number;
  holdHours: number;
  needsName: boolean;
  rescheduleVisitId?: string;
  /** Not logged in: offer "Log in" or "Continue as guest" (with the Turnstile check, siteKey). */
  guest?: { loginHref: string; siteKey: string | null };
  /** From the listing page's booking panel: the chosen room type (roomKey) and move-in date. */
  initialRoomKey?: string;
  initialMoveIn?: string;
};

const istDay = (iso: string) =>
  new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date(iso));

/** Schedule visit / Request to book (docs/design/screens/tenant/Request.dc.html). */
export function RequestForm(p: Props) {
  const { locale } = p;
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const id = useId();
  const captcha = useTurnstile(p.guest?.siteKey ?? null, locale);
  const [tab, setTab] = useState<"visit" | "book">(p.rescheduleVisitId ? "visit" : p.initialTab);
  // The page title names the open tab (the browser tab, history and screen readers).
  useEffect(() => {
    document.title = `${t(locale, tab === "visit" ? "scheduleVisit" : "requestToBook")} · NivasGo`;
  }, [locale, tab]);
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  // Guest: details on this screen; the request waits for the link emailed to them (docs/adr/0036 §6).
  const [asGuest, setAsGuest] = useState(false);
  const [guest, setGuest] = useState<Guest>(emptyGuest);
  const [guestSent, setGuestSent] = useState<string | null>(null);
  // The signed-in account's email isn't verified yet: the reason, with Resend link.
  const [unverified, setUnverified] = useState(false);
  // Consent errors show beside their box (next to the button), not in the note at the bottom.
  const [consentError, setConsentError] = useState<string | null>(null);
  const [termsError, setTermsError] = useState<string | null>(null);

  // visit
  const days = useMemo(() => [...new Set(p.slots.map(istDay))], [p.slots]);
  const [day, setDay] = useState(days[0] ?? "");
  const [slot, setSlot] = useState<string | null>(null);
  const [mode, setMode] = useState<"in_person" | "video">("in_person");
  const [note, setNote] = useState("");

  // booking
  const bookable = p.rooms.filter((r) => (r.available_beds ?? 0) > 0);
  const [room, setRoom] = useState(() =>
    Math.max(
      0,
      bookable.findIndex(
        (r) =>
          `${r.sharing}-${r.ac ? 1 : 0}-${r.attached_bath ? 1 : 0}-${r.rent_paise}` ===
          p.initialRoomKey,
      ),
    ),
  );
  // Move-in window: today .. today + 90 days (IST calendar dates), fixed when the form opens.
  const [[today, max]] = useState(() => {
    const day = (d: Date) =>
      new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(d);
    const now = new Date();
    return [day(now), day(new Date(now.getTime() + 90 * 86_400_000))] as const;
  });
  const [moveIn, setMoveIn] = useState(
    p.initialMoveIn && p.initialMoveIn >= today && p.initialMoveIn <= max ? p.initialMoveIn : today,
  );
  const [stay, setStay] = useState<1 | 3 | 6 | 12>(6);
  const [occupation, setOccupation] = useState("");
  const [employer, setEmployer] = useState("");
  const [name, setName] = useState("");
  const [consent, setConsent] = useState(false);
  const [womenOk, setWomenOk] = useState(false);
  const [womenError, setWomenError] = useState<string | null>(null);
  const chosen = bookable[room];

  /** Bookings & visits, with this request's summary at the top. */
  const done = (ref: string) => router.push(`/bookings?sent=1&ref=${encodeURIComponent(ref)}`);

  /** A guest's request: held until they open the link emailed to them. */
  const sendAsGuest = async (request: { visit: VisitIn } | { booking: BookingIn }) => {
    if (guest.name.trim().length < 2 || !guest.email.trim() || !guest.phone.trim()) {
      setError(errorMessage(locale, "validation_failed"));
      return;
    }
    if (!guest.terms) {
      setTermsError(errorMessage(locale, "terms_not_accepted"));
      return;
    }
    const r = await guestRequestAction({
      phone: guest.phone,
      name: guest.name,
      email: guest.email,
      acceptTerms: guest.terms,
      language: locale,
      request,
      turnstileToken: captcha.token,
    });
    captcha.reset();
    if (r.ok) {
      setGuestSent(guest.email.trim());
      return;
    }
    setError(
      "booking" in request
        ? bookingRequestError(locale, r.code, request.booking.move_in_date)
        : errorMessage(locale, r.code, r.retryAfter),
    );
  };
  const fail = (code: string) =>
    code === "email_not_verified"
      ? setUnverified(true)
      : code === "unauthenticated"
        ? router.push(
            `/login?next=${encodeURIComponent(window.location.pathname + window.location.search)}`,
          )
        : setError(errorMessage(locale, code));

  const submitVisit = () =>
    start(async () => {
      setError(null);
      setUnverified(false);
      setTermsError(null);
      setWomenError(null);
      if (!slot) {
        setError(tr("visit.pickTime"));
        return;
      }
      if (p.womenOnly && !p.rescheduleVisitId && !womenOk) {
        setWomenError(tr("request.womenOnlyNeeded"));
        return;
      }
      if (asGuest) {
        await sendAsGuest({
          visit: { property_id: p.propertyId, slot_at: slot, mode, note: note.trim() || null },
        });
        return;
      }
      if (p.needsName && !p.rescheduleVisitId && name.trim().length < 2) {
        setError(errorMessage(locale, "validation_failed"));
        return;
      }
      const r = p.rescheduleVisitId
        ? await sendRescheduleRequest(p.rescheduleVisitId, slot)
        : await sendVisitRequest({
            propertyId: p.propertyId,
            slotAt: slot,
            mode,
            note,
            name: p.needsName ? name.trim() : undefined,
          });
      if (r.ok) done(r.ref);
      else fail(r.code);
    });

  const submitBooking = () =>
    start(async () => {
      setError(null);
      setUnverified(false);
      setConsentError(null);
      setTermsError(null);
      setWomenError(null);
      if (!chosen) return;
      if (p.womenOnly && !womenOk) {
        setWomenError(tr("request.womenOnlyNeeded"));
        return;
      }
      if (!consent) {
        setConsentError(tr("book.consentNeeded"));
        if (asGuest && !guest.terms) setTermsError(errorMessage(locale, "terms_not_accepted"));
        return;
      }
      if (asGuest) {
        await sendAsGuest({
          booking: {
            property_id: p.propertyId,
            sharing: chosen.sharing,
            ac: chosen.ac,
            attached_bath: chosen.attached_bath,
            rent_paise: chosen.rent_paise,
            move_in_date: moveIn,
            stay_months: stay,
            note: note.trim() || null,
            occupation: occupation.trim() || null,
            employer_or_institute: employer.trim() || null,
            share_consent: consent,
          },
        });
        return;
      }
      if (p.needsName && name.trim().length < 2) {
        setError(errorMessage(locale, "validation_failed"));
        return;
      }
      const r = await sendBookingRequest({
        propertyId: p.propertyId,
        sharing: chosen.sharing,
        ac: chosen.ac,
        attachedBath: chosen.attached_bath,
        rentPaise: chosen.rent_paise,
        moveInDate: moveIn,
        stayMonths: stay,
        note,
        occupation,
        employer,
        consent,
        name: p.needsName ? name.trim() : undefined,
      });
      if (r.ok) done(r.ref);
      else if (r.code === "booking_request_too_early")
        setError(bookingRequestError(locale, r.code, moveIn));
      else fail(r.code);
    });

  const chip = (on: boolean) =>
    `min-h-11 rounded-control border px-3 ${on ? "border-ink bg-surface-subtle font-semibold text-ink-hover" : "border-line-input bg-surface"}`;
  const input = "field-control";

  if (guestSent) return <GuestCheckEmail locale={locale} email={guestSent} />;
  if (p.guest && !asGuest) {
    return (
      <GuestChoice locale={locale} loginHref={p.guest.loginHref} onGuest={() => setAsGuest(true)} />
    );
  }
  const womenBlock = p.womenOnly && !p.rescheduleVisitId && (
    <div className="flex flex-col gap-1">
      <div className="flex min-h-11 items-start gap-3">
        <input
          id={`${id}-women`}
          type="checkbox"
          className="mt-0.5 size-6 flex-none accent-ink"
          checked={womenOk}
          onChange={(e) => {
            setWomenOk(e.target.checked);
            if (e.target.checked) setWomenError(null);
          }}
          aria-invalid={!!womenError}
          aria-describedby={womenError ? `${id}-women-error` : undefined}
        />
        <label htmlFor={`${id}-women`} className="min-h-11">
          {tr("request.womenOnly")}
        </label>
      </div>
      <FieldError message={womenError} id={`${id}-women-error`} />
    </div>
  );
  const guestBlock = asGuest && (
    <>
      <GuestDetails locale={locale} guest={guest} onChange={setGuest} />
      {captcha.widget}
      {captcha.note}
    </>
  );
  // A guest's Terms box sits right above the button, with its error beside it.
  const termsBlock = asGuest && (
    <TermsField
      locale={locale}
      checked={guest.terms}
      onChange={(terms) => {
        setGuest({ ...guest, terms });
        if (terms) setTermsError(null);
      }}
      error={termsError}
    />
  );

  return (
    <div className="flex flex-col gap-5">
      {!p.rescheduleVisitId && (
        <div
          role="tablist"
          aria-label={tr("request.type")}
          className="grid grid-cols-2 gap-1 rounded-card bg-surface-subtle p-1"
        >
          {(["visit", "book"] as const).map((x) => (
            <button
              key={x}
              type="button"
              role="tab"
              aria-selected={tab === x}
              onClick={() => {
                setTab(x);
                setError(null);
              }}
              className={`h-11 rounded-control ${tab === x ? "border border-line bg-surface font-semibold" : "text-ink-muted"}`}
            >
              {x === "visit" ? tr("scheduleVisit") : tr("requestToBook")}
            </button>
          ))}
        </div>
      )}

      {tab === "visit" ? (
        <form
          className="flex flex-col gap-5"
          onSubmit={(e) => {
            e.preventDefault();
            submitVisit();
          }}
        >
          {p.slots.length === 0 ? (
            <p className="text-ink-muted">{tr("visit.noSlots")}</p>
          ) : (
            <>
              <fieldset>
                <legend className="mb-2 font-semibold">{tr("visit.pickDay")}</legend>
                <div className="flex flex-wrap gap-2">
                  {days.map((d) => {
                    const date = new Date(`${d}T12:00:00+05:30`);
                    return (
                      <button
                        key={d}
                        type="button"
                        aria-pressed={day === d}
                        onClick={() => {
                          setDay(d);
                          setSlot(null);
                        }}
                        className={chip(day === d)}
                      >
                        {formatDate(locale, date)}
                      </button>
                    );
                  })}
                </div>
              </fieldset>
              <fieldset>
                <legend className="mb-2 font-semibold">{tr("visit.hours")}</legend>
                <div className="flex flex-wrap gap-2">
                  {p.slots
                    .filter((s) => istDay(s) === day)
                    .map((s) => (
                      <button
                        key={s}
                        type="button"
                        aria-pressed={slot === s}
                        onClick={() => setSlot(s)}
                        className={chip(slot === s)}
                      >
                        {formatTime(new Date(s))}
                      </button>
                    ))}
                </div>
              </fieldset>
              {!p.rescheduleVisitId && (
                <>
                  <fieldset className="flex flex-wrap gap-4">
                    <legend className="mb-2 font-semibold">{tr("visit.mode")}</legend>
                    <label className="flex min-h-11 items-center gap-2">
                      <input
                        type="radio"
                        name={`${id}-mode`}
                        className="size-5 accent-ink"
                        checked={mode === "in_person"}
                        onChange={() => setMode("in_person")}
                      />
                      {tr("visit.inPerson")}
                    </label>
                    {p.videoVisits && (
                      <label className="flex min-h-11 items-center gap-2">
                        <input
                          type="radio"
                          name={`${id}-mode`}
                          className="size-5 accent-ink"
                          checked={mode === "video"}
                          onChange={() => setMode("video")}
                        />
                        {tr("visit.video")}
                      </label>
                    )}
                  </fieldset>
                  {p.needsName && !asGuest && (
                    <label className="field-box">
                      <span className="field-label">{tr("request.yourName")}</span>
                      <input
                        required
                        minLength={2}
                        maxLength={80}
                        value={name}
                        onChange={(e) => setName(e.target.value)}
                        autoComplete="name"
                        className={input}
                      />
                    </label>
                  )}
                  <label className="field-box">
                    <span className="field-label">{tr("visit.note")}</span>
                    <textarea
                      rows={2}
                      maxLength={300}
                      value={note}
                      onChange={(e) => setNote(e.target.value)}
                      className="field-control"
                    />
                  </label>
                </>
              )}
              {guestBlock}
              <p className="text-small text-ink-muted">
                {tr("visit.replyInfo", { hours: p.respondHours })}
              </p>
              {womenBlock}
              {termsBlock}
              <button
                type="submit"
                disabled={pending || !slot}
                className="h-11 rounded-chip bg-ink px-5 font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover"
              >
                {slot
                  ? tr("visit.submit", {
                      when: `${formatDate(locale, new Date(slot))}, ${formatTime(new Date(slot))}`,
                    })
                  : tr("visit.pickTime")}
              </button>
            </>
          )}
        </form>
      ) : bookable.length === 0 ? (
        <p className="text-ink-muted">{tr("book.noRooms")}</p>
      ) : (
        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            submitBooking();
          }}
        >
          {/* Radios, not a select: a long room name wraps on a phone instead of being cut off. */}
          <fieldset className="flex flex-col gap-2">
            <legend className="mb-1 font-medium">{tr("rooms.type")}</legend>
            {bookable.map((r, i) => (
              <label
                key={i}
                className={`flex min-h-11 items-start gap-3 rounded-control border px-3 py-2 ${room === i ? "border-ink bg-surface-subtle" : "border-line-input bg-surface"}`}
              >
                <input
                  type="radio"
                  name={`${id}-room`}
                  checked={room === i}
                  onChange={() => setRoom(i)}
                  className="mt-0.5 size-5 flex-none accent-ink"
                />
                <span className="min-w-0 break-words">
                  <b>{formatPaise(r.rent_paise)}</b> · {roomTypeText(locale, r)}
                </span>
              </label>
            ))}
          </fieldset>
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="field-box">
              <span className="field-label">{tr("filters.moveIn")}</span>
              <MoveInPicker
                locale={locale}
                required
                min={today}
                max={max}
                value={moveIn}
                onChange={(v) => setMoveIn(v)}
                className={input}
              />
            </label>
            <label className="field-box">
              <span className="field-label">{tr("book.stay")}</span>
              <Select
                value={String(stay)}
                onChange={(v) => setStay(Number(v) as 1 | 3 | 6 | 12)}
                className={`${input} w-full after:absolute after:inset-0 after:content-['']`}
                wrapperClassName="inline-grid w-full min-w-0"
                locale={locale}
                label={tr("book.stay")}
                options={([1, 3, 6, 12] as const).map((m) => ({
                  value: String(m),
                  label: tr(`stay.${m}`),
                }))}
              />
            </label>
          </div>
          {p.needsName && !asGuest && (
            <label className="field-box">
              <span className="field-label">{tr("request.yourName")}</span>
              <input
                required
                minLength={2}
                maxLength={80}
                value={name}
                onChange={(e) => setName(e.target.value)}
                autoComplete="name"
                className={input}
              />
            </label>
          )}
          <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
            <label className="field-box">
              <span className="field-label">{tr("book.occupation")}</span>
              <input
                maxLength={60}
                value={occupation}
                onChange={(e) => setOccupation(e.target.value)}
                className={input}
              />
            </label>
            <label className="field-box">
              <span className="field-label">{tr("book.employer")}</span>
              <input
                maxLength={80}
                value={employer}
                onChange={(e) => setEmployer(e.target.value)}
                className={input}
              />
            </label>
          </div>
          {chosen && (
            <dl className="flex flex-col gap-2 rounded-card bg-surface-subtle p-4">
              <div className="flex justify-between">
                <dt>{tr("book.rent")}</dt>
                <dd>{formatPaise(chosen.rent_paise)}</dd>
              </div>
              <div className="flex justify-between">
                <dt>{tr("book.deposit")}</dt>
                <dd>{formatPaise(chosen.deposit_paise)}</dd>
              </div>
              <div className="flex justify-between font-semibold">
                <dt>{tr("bookingAmount")}</dt>
                <dd>{formatPaise(p.bookingAmountPaise)}</dd>
              </div>
              <p className="text-small text-ink-muted">
                {tr("book.payInfo", { hours: p.holdHours })}
              </p>
            </dl>
          )}
          {guestBlock}
          {/* Consent next to the button that sends the request, with its error beside it. */}
          <div className="flex flex-col gap-1">
            <div className="flex min-h-11 items-start gap-3">
              <input
                id={`${id}-consent`}
                type="checkbox"
                className="mt-0.5 size-6 flex-none accent-ink"
                checked={consent}
                onChange={(e) => {
                  setConsent(e.target.checked);
                  if (e.target.checked) setConsentError(null);
                }}
                aria-invalid={!!consentError}
                aria-describedby={consentError ? `${id}-consent-error` : undefined}
              />
              <label htmlFor={`${id}-consent`} className="min-h-11">
                {tr("book.consent")}
              </label>
            </div>
            <FieldError message={consentError} id={`${id}-consent-error`} />
          </div>
          {womenBlock}
          {termsBlock}
          <button
            type="submit"
            disabled={pending}
            aria-label={tr("requestToBook")}
            className="h-11 rounded-chip bg-ink px-5 font-semibold text-surface disabled:opacity-60 hover:bg-ink-hover"
          >
            {tr("requestToBook")}
          </button>
        </form>
      )}
      {error && (
        <p role="alert" className="rounded-control bg-warn-bg px-3 py-2 text-warn-text">
          {error}
        </p>
      )}
      {unverified && (
        <div
          role="alert"
          className="flex flex-col gap-2 rounded-control bg-warn-bg px-3 py-2 text-warn-text"
        >
          <p>{errorMessage(locale, "email_not_verified")}</p>
          <ResendLink locale={locale} />
        </div>
      )}
    </div>
  );
}
