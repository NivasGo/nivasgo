import {
  myBookings,
  myDisputes,
  myUpiPayments,
  myVisits,
  payOptions,
  visitSlots,
  type AppRoutersUpiPaymentsMethodOut,
  type Dispute,
  type TenantBooking,
  type TenantVisit,
  type UpiPayment,
} from "@nivasgo/api-client";
import {
  errorMessage,
  formatDate,
  formatDayMonth,
  formatPaise,
  formatTime,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { payBookingAction } from "@/app/payment/actions";
import { PayButton } from "@/components/PayButton";
import { PublicShell } from "@/components/PublicShell";
import { ReportProblem } from "@/components/ReportProblem";
import { mobileLoginEnabled } from "@/lib/auth-options";
import { UpiStateCard, upiStateOf, type UpiState } from "@/components/UpiState";
import { AcceptTimeButton, CancelRequestButton, Countdown } from "@/components/RequestActions";
import { SetPasswordInline } from "@/components/auth/SetPasswordInline";
import { roomTypeText } from "@/components/room-text";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";
import { cancelReasonText } from "@/lib/cancel";
import { reasonText } from "@/lib/upi";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "bookingsAndVisits"), robots: { index: false, follow: false } };
}

type Item = ({ kind: "visit" } & TenantVisit) | ({ kind: "booking" } & TenantBooking);

const when = (locale: Locale, iso: string) =>
  `${formatDate(locale, new Date(iso))}, ${formatTime(new Date(iso))}`;
const OPEN = ["requested", "confirmed", "new_time_proposed", "accepted"];
/** UPI order states whose card has its own Pay / Pay again / Start again: the booking's top button stays hidden. */
const CARD_PAYS: UpiState[] = ["pay", "not_received", "expired"];

function statusLabel(locale: Locale, item: Item): string {
  const key =
    item.kind === "visit"
      ? (
          {
            requested: "visit.requested",
            confirmed: "visit.confirmed",
            new_time_proposed: "visit.newTimeProposed",
            completed: "visit.completed",
            declined: "visit.declined",
            expired: "visit.expired",
            cancelled: "status.cancelled",
          } as const
        )[item.status]
      : (
          {
            requested: "booking.requested",
            accepted: "paymentDue",
            confirmed: "booking.confirmed",
            moved_in: "booking.movedIn",
            moved_out: "booking.movedOut",
            declined: "booking.declined",
            expired: "booking.expired",
            cancelled: "status.cancelled",
          } as const
        )[item.status];
  return t(locale, key);
}

function summary(locale: Locale, item: Item): string {
  if (item.kind === "visit") {
    if (item.status === "new_time_proposed" && item.proposed_slot_at)
      return t(locale, "visit.ownerSuggests", { when: when(locale, item.proposed_slot_at) });
    return t(locale, "visit.when", {
      when: when(locale, item.slot_at),
      mode: t(locale, item.mode === "video" ? "visit.video" : "visit.inPerson"),
    });
  }
  return `${roomTypeText(locale, item)} · ${t(locale, "moveIn")} ${formatDayMonth(locale, item.move_in_date)}`;
}

function Outcome({ locale, item }: { locale: Locale; item: Item }) {
  if (item.status === "declined" && item.decline_reason)
    return (
      <p className="text-danger">
        {t(locale, "request.declined", { reason: item.decline_reason })}
      </p>
    );
  if (item.status === "cancelled" && (item.cancel_reason_code || item.cancel_reason))
    return (
      <p className="text-ink-muted">
        {t(locale, "request.cancelled", { reason: cancelReasonText(locale, item) })}
      </p>
    );
  if (item.kind === "visit" && item.status === "completed")
    return <p className="text-ink-muted">{t(locale, "visit.reason.completed")}</p>;
  // A visit that expired after it was confirmed: it did not happen or the owner never confirmed it.
  if (
    item.kind === "visit" &&
    item.status === "expired" &&
    item.events.some((e) => e.status === "confirmed")
  )
    return <p className="text-ink-muted">{t(locale, "visit.reason.noShow")}</p>;
  if (item.status === "expired")
    return <p className="text-ink-muted">{t(locale, "request.expired")}</p>;
  if (item.status === "requested")
    return (
      <p className="text-ink-muted">
        {t(locale, "request.replyBy", { when: when(locale, item.respond_by) })}
      </p>
    );
  return null;
}

function ContactBlock({ locale, item }: { locale: Locale; item: Item }) {
  if (!item.contact) return null;
  const digits = item.contact.phone.replace(/\D/g, "");
  return (
    <section
      aria-label={t(locale, "contact.title")}
      className="flex flex-col gap-2 rounded-card border border-line p-4"
    >
      <b>{t(locale, "contact.title")}</b>
      <span>{item.contact.address}</span>
      <div className="flex flex-wrap gap-2">
        <a
          href={`https://www.google.com/maps/search/?api=1&query=${encodeURIComponent(item.contact.address)}`}
          target="_blank"
          rel="noreferrer"
          className="flex h-11 items-center rounded-chip border border-line-input px-4 text-ink no-underline"
        >
          {t(locale, "contact.directions")}
        </a>
        <a
          href={`tel:${item.contact.phone}`}
          className="flex h-11 items-center rounded-chip border border-line-input px-4 text-ink no-underline"
        >
          {t(locale, "contact.call")}
        </a>
        <a
          href={`https://wa.me/${digits}`}
          target="_blank"
          rel="noreferrer"
          className="flex h-11 items-center rounded-chip border border-line-input px-4 text-ink no-underline"
        >
          {t(locale, "contact.whatsapp")}
        </a>
      </div>
    </section>
  );
}

function BookingSteps({ locale, b }: { locale: Locale; b: TenantBooking }) {
  const at = (status: string) => b.events.find((e) => e.status === status)?.at;
  const bed = b.bed ? `${b.bed.room_label} ${b.bed.bed_label}` : "";
  const steps: {
    done: boolean;
    current: boolean;
    text: string;
    at?: string;
    extra?: React.ReactNode;
  }[] = [
    { done: true, current: false, text: t(locale, "step.sent"), at: at("requested") },
    {
      done: ["accepted", "confirmed", "moved_in"].includes(b.status),
      current: b.status === "requested",
      text: b.bed ? t(locale, "step.accepted", { bed }) : t(locale, "booking.accepted"),
      at: at("accepted"),
    },
    {
      done: ["confirmed", "moved_in"].includes(b.status),
      current: b.status === "accepted",
      text:
        b.status === "accepted" || b.status === "requested"
          ? t(locale, "step.pay", { amount: formatPaise(b.booking_amount_paise) })
          : t(locale, "step.paid"),
      at: at("confirmed"),
      extra:
        b.status === "accepted" && b.hold_expires_at ? (
          <span className="text-warn-text">
            {" "}
            · {t(locale, "step.payBy", { when: when(locale, b.hold_expires_at) })}
          </span>
        ) : null,
    },
    {
      done: b.status === "moved_in",
      current: b.status === "confirmed",
      text: t(locale, "step.moveIn", { date: formatDayMonth(locale, b.move_in_date) }),
    },
  ];
  return (
    <ol aria-label={t(locale, "bookings.progress")} className="flex flex-col gap-3">
      {steps.map((s, i) => (
        <li key={i} className="flex items-start gap-3">
          <span
            aria-hidden
            className={`mt-0.5 flex size-6 shrink-0 items-center justify-center rounded-full text-small ${
              s.done
                ? "bg-ink text-surface"
                : s.current
                  ? "border-2 border-accent"
                  : "border-2 border-line-input"
            }`}
          >
            {s.done ? "✓" : ""}
          </span>
          <span>
            <b className={s.current ? "font-semibold" : "font-medium"}>{s.text}</b>
            {s.at && <span className="text-ink-muted"> · {when(locale, s.at)}</span>}
            {s.extra}
          </span>
        </li>
      ))}
    </ol>
  );
}

function Disputes({ locale, item, disputes }: { locale: Locale; item: Item; disputes: Dispute[] }) {
  if (item.kind !== "booking") return null;
  // Reports about a Pay by UPI payment (kind upi_payment) show with that payment (UpiStateCard), not here.
  const mine = disputes.filter((d) => d.booking_id === item.id && d.kind !== "upi_payment");
  return (
    <div className="flex flex-col gap-2">
      {mine.map((d) => (
        <div key={d.id} className="rounded-card bg-surface-subtle p-3 text-small">
          <b>
            {t(locale, "dispute.reported", {
              kind: t(locale, `dispute.kind.${d.kind}` as MessageKey),
            })}
          </b>{" "}
          · {formatDayMonth(locale, d.created_at)}
          <span className="block">
            {d.resolution
              ? t(locale, "dispute.answer", { answer: d.resolution })
              : t(locale, "dispute.waiting")}
          </span>
        </div>
      ))}
      {!mine.some((d) => d.status === "open") && (
        <ReportProblem locale={locale} bookingId={item.id} />
      )}
    </div>
  );
}

type PayOpts = { upi: AppRoutersUpiPaymentsMethodOut; online: AppRoutersUpiPaymentsMethodOut };

/** The newest Pay by UPI order of this booking's booking amount. */
function orderFor(item: Item, orders: UpiPayment[]): UpiPayment | undefined {
  if (item.kind !== "booking") return undefined;
  return orders.find((o) => o.purpose === "booking_amount" && o.booking_ref === item.ref);
}

function Detail({
  locale,
  item,
  disputes,
  order,
  payOpts,
  mobileLogin,
}: {
  locale: Locale;
  item: Item;
  disputes: Dispute[];
  order?: UpiPayment;
  payOpts?: PayOpts;
  mobileLogin: boolean;
}) {
  const open = OPEN.includes(item.status);
  return (
    <section
      aria-label={item.listing.name}
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5"
    >
      <div className="flex items-start gap-3">
        <div className="h-[3.75rem] w-20 shrink-0 overflow-hidden rounded-control bg-surface-subtle">
          {item.listing.cover_photo_url && (
            // eslint-disable-next-line @next/next/no-img-element -- CDN WebP
            <img
              src={item.listing.cover_photo_thumb_url ?? item.listing.cover_photo_url}
              alt=""
              className="size-full object-cover"
            />
          )}
        </div>
        <div className="flex min-w-0 flex-1 flex-col">
          <b className="text-body">{item.listing.name}</b>
          <span className="text-small text-ink-muted">
            {item.kind === "booking" && item.bed
              ? `${t(locale, "owner.bedOption", { room: item.bed.room_label, bed: item.bed.bed_label })} · `
              : ""}
            {summary(locale, item)}
            {item.kind === "booking" && ` · ${formatPaise(item.rent_paise)}`}
          </span>
          <span className="text-small text-ink-muted tabular-nums">
            {t(locale, "ref.label", { ref: item.ref })}
          </span>
          {item.kind === "booking" && (
            <span className="text-small text-ink-muted" data-testid="payee-owner">
              {t(locale, "payee.owner", { name: item.listing.payee_name })}
            </span>
          )}
        </div>
        <Link
          href={`/listing/${item.listing.slug}`}
          className="flex min-h-11 items-center text-small"
        >
          {t(locale, "bookings.viewListing")}
        </Link>
      </div>

      {item.kind === "booking" &&
        ["requested", "accepted", "confirmed", "moved_in"].includes(item.status) && (
          <BookingSteps locale={locale} b={item} />
        )}
      <Outcome locale={locale} item={item} />

      {item.kind === "booking" && item.status === "accepted" && item.hold_expires_at && (
        <div className="flex flex-col gap-1 rounded-card bg-warn-bg p-4 text-warn-text">
          <b>
            <Countdown until={item.hold_expires_at} locale={locale} labelKey="bookings.heldLeft" />
          </b>
          {order && upiStateOf(order) === "waiting" ? null : payOpts?.upi.offered ? (
            // Said paid by UPI: no second way to pay while the owner checks (whatever the options say now).
            <>
              {order && CARD_PAYS.includes(upiStateOf(order)) ? null : ( // the order's card below has its Pay button
                <Link
                  href={`/payment/choose?booking=${item.ref}`}
                  data-testid="pay-booking"
                  className="flex h-11 items-center justify-center self-start rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:bg-ink-hover"
                >
                  {t(locale, "upay.payButton", { amount: formatPaise(item.booking_amount_paise) })}
                </Link>
              )}
              <span className="text-small">{t(locale, "upay.nofee")}</span>
            </>
          ) : item.pay_online ? (
            <>
              <PayButton
                label={t(locale, "bookings.payOnline", {
                  amount: formatPaise(item.booking_amount_paise),
                })}
                start={payBookingAction.bind(null, item.id)}
                locale={locale}
                className="flex h-11 items-center justify-center self-start rounded-chip bg-ink px-5 font-semibold text-surface hover:bg-ink-hover"
              />
              <span className="text-small">{t(locale, "bookings.payOnlineNote")}</span>
              {payOpts && (
                <span className="text-small" data-testid="upi-reason">
                  {t(locale, "upay.notOffered", {
                    method: t(locale, "upay.upi"),
                    reason: reasonText(locale, payOpts.upi.reason),
                  })}
                </span>
              )}
            </>
          ) : (
            <span>
              {t(locale, "bookings.payOwner", { amount: formatPaise(item.booking_amount_paise) })}
            </span>
          )}
        </div>
      )}
      {item.kind === "booking" && item.payment_status && (
        <p className={item.payment_status === "paid" ? "text-available" : "text-ink-muted"}>
          {t(
            locale,
            item.payment_status === "paid"
              ? "bookings.paidOnline"
              : item.payment_status === "refunded"
                ? "bookings.refunded"
                : "bookings.refunding",
            { amount: formatPaise(item.booking_amount_paise) },
          )}
          {item.payment_ref && (
            <span className="block text-small text-ink-muted tabular-nums">
              {t(locale, "ref.payment", { ref: item.payment_ref })}
              {item.refund_ref && ` · ${t(locale, "ref.refund", { ref: item.refund_ref })}`}
            </span>
          )}
        </p>
      )}

      {item.kind === "visit" && item.status === "new_time_proposed" && (
        <div className="flex flex-col gap-2">
          <span className="text-ink-muted">
            {t(locale, "visit.youAsked", { when: when(locale, item.slot_at) })}
          </span>
          <div className="flex flex-wrap gap-2">
            <AcceptTimeButton id={item.id} locale={locale} />
            <Link
              href={`/listing/${item.listing.slug}/request?reschedule=${item.id}`}
              className="flex h-11 items-center rounded-chip border border-line-input px-4 text-ink no-underline"
            >
              {t(locale, "visit.pickAnother")}
            </Link>
          </div>
        </div>
      )}

      {order && (
        <UpiStateCard
          order={order}
          disputes={disputes}
          locale={locale}
          link
          mobileLogin={mobileLogin}
        />
      )}
      <ContactBlock locale={locale} item={item} />
      <Disputes locale={locale} item={item} disputes={disputes} />
      {open && (
        <div>
          <CancelRequestButton
            kind={item.kind}
            id={item.id}
            locale={locale}
            labelKey={
              item.kind === "booking" && item.status !== "requested"
                ? "request.cancelBooking"
                : "request.cancel"
            }
            money={
              item.kind === "booking" && item.if_cancelled
                ? {
                    outcome: item.if_cancelled,
                    amountPaise: item.booking_amount_paise,
                    property: item.listing.name,
                    bed: item.bed
                      ? t(locale, "owner.bedOption", {
                          room: item.bed.room_label,
                          bed: item.bed.bed_label,
                        })
                      : null,
                  }
                : undefined
            }
          />
        </div>
      )}
    </section>
  );
}

/**
 * Right after Schedule visit / Request to book (?sent=1&ref=…): what was sent, when the owner usually
 * replies, what happens next, and (for an account with no password yet) "Set a password to track this
 * request". The tenant is signed in here, guests included: nothing asks them to log in.
 */
function SentSummary({
  locale,
  item,
  holdHours,
  last4,
  hasPassword,
  mobileLogin,
}: {
  locale: Locale;
  item: Item;
  holdHours: number;
  last4: string | null;
  hasPassword: boolean;
  mobileLogin: boolean;
}) {
  const hours = Math.max(
    1,
    Math.round((Date.parse(item.respond_by) - Date.parse(item.created_at)) / 3_600_000),
  );
  const steps =
    item.kind === "booking"
      ? [
          t(locale, mobileLogin ? "sent.book.step1" : "sent.book.step1.email"),
          t(locale, "sent.book.step2", {
            amount: formatPaise(item.booking_amount_paise),
            hours: holdHours,
          }),
          t(locale, "sent.book.step3", {
            date: formatDate(locale, new Date(`${item.move_in_date}T12:00:00+05:30`)),
          }),
        ]
      : [
          t(locale, mobileLogin ? "sent.visit.step1" : "sent.visit.step1.email"),
          t(locale, "sent.visit.step2"),
          t(locale, "sent.visit.step3", { when: when(locale, item.slot_at) }),
        ];
  const row = (label: string, value: string) => (
    <div className="flex flex-col gap-0.5 sm:flex-row sm:justify-between sm:gap-4">
      <dt className="text-ink-muted">{label}</dt>
      <dd className="font-semibold sm:text-right">{value}</dd>
    </div>
  );
  return (
    <section
      role="status"
      aria-labelledby="sent-title"
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-5"
    >
      <div className="flex flex-col gap-1">
        <h2 id="sent-title" className="type-h3">
          {t(locale, "guest.sentTitle")}
        </h2>
        <p className="text-ink-muted">
          {item.listing.name} · <span className="whitespace-nowrap tabular-nums">{item.ref}</span>
        </p>
      </div>
      <dl className="flex flex-col gap-2 rounded-card bg-surface-subtle p-4">
        {item.kind === "booking" ? (
          <>
            {row(t(locale, "sent.room"), roomTypeText(locale, item))}
            {row(
              t(locale, "book.rent"),
              `${formatPaise(item.rent_paise)} ${t(locale, "perBedMonth")}`,
            )}
            {row(
              t(locale, "moveIn"),
              formatDate(locale, new Date(`${item.move_in_date}T12:00:00+05:30`)),
            )}
            {row(
              t(locale, "bookingAmount"),
              t(locale, "sent.amountIfAccepted", {
                amount: formatPaise(item.booking_amount_paise),
              }),
            )}
          </>
        ) : (
          row(
            t(locale, "sent.visit"),
            t(locale, "visit.when", {
              when: when(locale, item.slot_at),
              mode: t(locale, item.mode === "video" ? "visit.video" : "visit.inPerson"),
            }),
          )
        )}
      </dl>
      <p className="font-semibold">
        {t(locale, "sent.replyWithin", { hours, when: when(locale, item.respond_by) })}
      </p>
      <div className="flex flex-col gap-2">
        <h3 className="font-body text-lead font-semibold">{t(locale, "sent.next")}</h3>
        <ol className="flex flex-col gap-2">
          {steps.map((text, i) => (
            <li key={i} className="flex items-start gap-3">
              <span
                aria-hidden
                className="flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-line-input text-small"
              >
                {i + 1}
              </span>
              <span>{text}</span>
            </li>
          ))}
        </ol>
      </div>
      {last4 && <SetPasswordInline locale={locale} last4={last4} hasPassword={hasPassword} />}
    </section>
  );
}

// Bookings & visits (docs/design/screens/web/Account.dc.html, tenant/MyRequests.dc.html).
export default async function BookingsPage({
  searchParams,
}: {
  searchParams: Promise<{ ref?: string; id?: string; sent?: string }>;
}) {
  const locale = await getLocale();
  const city = await getCity();
  const { ref: rawRef, id, sent } = await searchParams;
  // Links in SMS/email point here with the readable reference (BK-/VS-); older ones with the id.
  const ref = rawRef && /^(BK|VS)-[2-9A-HJ-NP-Z]{6}$/.test(rawRef) ? rawRef : undefined;
  const user = await currentUser(WEB_SESSION);
  if (!user) {
    // The reference survives the login.
    const back = ref
      ? `/bookings?ref=${ref}`
      : id && /^[0-9a-f-]{36}$/i.test(id)
        ? `/bookings?id=${id}`
        : "/bookings";
    redirect(`/login?next=${encodeURIComponent(back)}`);
  }
  const client = await sessionClient(WEB_SESSION);
  const [visits, bookings, disputes, upiOrders] = await Promise.all([
    myVisits({ client, query: { limit: 50 } }),
    myBookings({ client, query: { limit: 50 } }),
    myDisputes({ client }),
    myUpiPayments({ client }),
  ]);
  const failed = !visits.data || !bookings.data;
  const items: Item[] = [
    ...(visits.data?.items ?? []).map((v) => ({ kind: "visit" as const, ...v })),
    ...(bookings.data?.items ?? []).map((b) => ({ kind: "booking" as const, ...b })),
  ].sort((a, b) => b.created_at.localeCompare(a.created_at));
  const selected = items.find((i) => (ref ? i.ref === ref : i.id === id)) ?? items[0];
  const order = selected ? orderFor(selected, upiOrders.data?.items ?? []) : undefined;
  const payOpts =
    selected?.kind === "booking" && selected.status === "accepted"
      ? (
          await payOptions({
            client,
            query: { purpose: "booking_amount", booking_id: selected.id },
          })
        ).data
      : undefined;
  // Only while the request just sent is still waiting: after the owner replies it is stale.
  const justSent = sent && selected?.status === "requested" ? selected : undefined;
  const holdHours = justSent
    ? ((await visitSlots({ client, path: { slug: justSent.listing.slug } })).data?.hold_hours ?? 24)
    : 24;
  // The summary offers "Set a password" itself, so the header banner stays out of the way.
  const mobileLogin = await mobileLoginEnabled();
  const offerPassword = !!justSent && !user.has_password;

  return (
    <PublicShell locale={locale} city={city} tab="bookings" muted passwordPrompt={!offerPassword}>
      <div className="mx-auto flex max-w-[75rem] flex-col gap-4 px-4 py-6 sm:px-6">
        <h1 className="type-h1">{t(locale, "bookingsAndVisits")}</h1>
        {justSent && (
          <SentSummary
            locale={locale}
            item={justSent}
            holdHours={holdHours}
            last4={user.phone ? user.phone.slice(-4) : null}
            hasPassword={!!user.has_password}
            mobileLogin={mobileLogin}
          />
        )}
        {failed ? (
          <p role="alert" className="text-danger">
            {errorMessage(locale, "network_error")}
          </p>
        ) : items.length === 0 ? (
          <p className="text-ink-muted">
            {t(locale, "bookings.empty")}{" "}
            <Link href={`/search?city=${city}`}>{t(locale, "search")}</Link>
          </p>
        ) : (
          <div className="flex flex-col gap-4 md:flex-row md:items-start">
            <nav
              aria-label={t(locale, "bookingsAndVisits")}
              className="flex flex-col gap-2 md:w-[22.5rem]"
            >
              {items.map((item) => (
                <Link
                  key={item.id}
                  href={`/bookings?ref=${item.ref}`}
                  aria-current={item.id === selected?.id ? "true" : undefined}
                  className={`flex flex-col gap-1 rounded-card border bg-surface p-3 text-ink no-underline ${
                    item.id === selected?.id ? "border-ink" : "border-line"
                  }`}
                >
                  <span className="flex gap-2 text-label">
                    <span className="text-ink-muted">
                      {t(locale, `request.kind.${item.kind}` as MessageKey)}
                    </span>
                    <span className={OPEN.includes(item.status) ? "text-ink" : "text-ink-muted"}>
                      {statusLabel(locale, item)}
                    </span>
                  </span>
                  <b>{item.listing.name}</b>
                  <span className="text-small text-ink-muted">{summary(locale, item)}</span>
                  <span className="whitespace-nowrap text-small text-ink-muted tabular-nums">
                    {item.ref}
                  </span>
                </Link>
              ))}
            </nav>
            <div className="min-w-0 flex-1">
              {selected && (
                <Detail
                  locale={locale}
                  item={selected}
                  disputes={disputes.data ?? []}
                  order={order}
                  payOpts={payOpts}
                  mobileLogin={mobileLogin}
                />
              )}
            </div>
          </div>
        )}
      </div>
    </PublicShell>
  );
}
