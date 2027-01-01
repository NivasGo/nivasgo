import type { NeedsItem, NeedsYouNow as Needs } from "@nivasgo/api-client";
import {
  formatDate,
  formatDateTime,
  formatDayMonth,
  formatPaise,
  formatTime,
  t,
  taskReason,
  taskTitle,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import Link from "next/link";
import type { ReactNode } from "react";
import { openFor } from "@/components/ComplaintTimeline";
import { Countdown } from "@/components/RequestActions";
import { OpButton } from "@/components/owner/OpButton";
import { RemindButton } from "@/components/owner/RemindButton";
import { RequestReply } from "@/components/owner/RequestReply";
import { VisitCheck } from "@/components/owner/VisitCheck";
import { RefundForm } from "@/components/owner/upi/RefundForm";
import { UpiPaymentActions } from "@/components/owner/upi/UpiPaymentActions";
import { upiSaysPaid } from "@/components/owner/upi/format";
import { IconTile, btn, panel } from "@/components/owner/ui";
import { keepRefs } from "@/components/RefText";

const PAGE: Record<NeedsItem["kind"], string> = {
  request: "/owner/requests",
  visit_check: "/owner/requests",
  upi_payment: "/owner/payments/upi",
  upi_refund: "/owner/payments/upi#late",
  unpaid_rent: "/owner/payments",
  task: "/owner/tasks",
  complaint: "/owner/complaints",
  confirm_beds: "/owner/beds",
};

/**
 * Needs you now (Srini, owner experience pass 2026-12-07; docs/adr/0032 §5): first on Today, one list ordered by
 * urgency (the API's order), each item with its action. People see first names, rooms and readable references.
 */
export function NeedsYouNow({
  locale,
  needs,
  propertyId,
  operatorId,
  freshness,
  freshnessPropertyId,
  allProperties = false,
}: {
  locale: Locale;
  needs: Needs;
  /** The property "Remind all" works on; with every property shown there is no such button (each row has Remind). */
  propertyId: string;
  operatorId: string;
  /** "Beds last confirmed on …": the detail of the daily check, for the property it is about. */
  freshness?: string;
  freshnessPropertyId?: string;
  /** Today shows all properties: each item says which one it is at. */
  allProperties?: boolean;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const unpaid = needs.items.filter((i) => i.kind === "unpaid_rent");
  const canRemind = !allProperties && unpaid.some((i) => i.actions.includes("remind_all"));
  const more = (Object.entries(needs.more) as [NeedsItem["kind"], number][]).filter(
    ([, n]) => n > 0,
  );
  return (
    <section aria-labelledby="needs-you-now" className={`flex flex-col gap-2 ${panel}`}>
      <div className="flex flex-wrap items-center justify-between gap-2">
        <h2 id="needs-you-now" className="flex items-center gap-3 type-h3">
          <IconTile name="bell" size="sm" />
          {tr("nyn.title")}
        </h2>
      </div>
      {needs.items.length === 0 ? (
        <p className="text-ink-muted">{tr("nyn.empty")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {needs.items.map((item) => (
            <Item
              key={`${item.kind}-${item.id}`}
              locale={locale}
              item={item}
              freshness={item.property_id === freshnessPropertyId ? freshness : undefined}
              where={allProperties ? item.property_name : undefined}
              operatorId={operatorId}
              holdHours={needs.hold_hours}
            />
          ))}
        </ul>
      )}
      {more.length > 0 && (
        <p className="flex flex-wrap gap-x-4 text-small">
          {more.map(([kind, n]) => (
            <Link key={kind} href={PAGE[kind]} className="inline-flex min-h-11 items-center">
              {tr("nyn.more", { count: n })} · {tr(MORE_LABEL[kind])}
            </Link>
          ))}
        </p>
      )}
      {canRemind && (
        <OpButton
          op={{ op: "remind", propertyId }}
          label={tr("oc.remindAll")}
          kind="secondary"
          done={tr("oc.reminded", { count: unpaid.length + (needs.more.unpaid_rent ?? 0) })}
          locale={locale}
        />
      )}
    </section>
  );
}

const MORE_LABEL: Record<NeedsItem["kind"], MessageKey> = {
  request: "owner.requestsTitle",
  visit_check: "owner.requestsTitle",
  upi_payment: "uo.title",
  upi_refund: "uo.late.title",
  unpaid_rent: "oc.kpi.pending",
  task: "oc.nav.tasks",
  complaint: "cp.dash.title",
  confirm_beds: "oc.nav.beds",
};

function Row({
  title,
  detail,
  urgent,
  where,
  children,
}: {
  /** The property's name, when Today shows all properties. */
  where?: string;
  title: ReactNode;
  detail?: ReactNode;
  urgent?: boolean;
  children: ReactNode;
}) {
  return (
    <li className="flex flex-wrap items-center justify-between gap-x-3 gap-y-2 py-3">
      <span className="min-w-0 flex-1 basis-48">
        {where && <span className="block text-small text-ink-muted">{where}</span>}
        <b className="block">{title}</b>
        {detail && (
          <span
            className={`block text-small tabular-nums ${urgent ? "text-warn-text" : "text-ink-muted"}`}
          >
            {keepRefs(detail)}
          </span>
        )}
      </span>
      <span className="flex flex-wrap items-center gap-2">{children}</span>
    </li>
  );
}

/**
 * A request to book says who and what (Srini, owner walk fixes 2026-12-07, item 2): "Kiran · IT employee ·
 * 3 sharing · ₹7,500" (rent per bed / month); a missing part is left out.
 */
export function requestToBookTitle(
  locale: Locale,
  r: {
    first_name?: string | null;
    occupation?: string | null;
    sharing?: number | null;
    rent_paise?: number | null;
  },
): string {
  const sharing =
    r.sharing == null
      ? ""
      : r.sharing === 1
        ? t(locale, "sharing.single")
        : t(locale, "sharing.n", { n: r.sharing });
  return [
    r.first_name,
    r.occupation,
    sharing,
    r.rent_paise != null ? formatPaise(r.rent_paise) : "",
  ]
    .filter(Boolean)
    .join(" · ");
}

function Item({
  locale,
  item,
  freshness,
  where,
  operatorId,
  holdHours,
}: {
  locale: Locale;
  item: NeedsItem;
  where?: string;
  operatorId: string;
  freshness?: string;
  holdHours: number;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  switch (item.kind) {
    case "request": {
      const kind = item.request_kind ?? "booking";
      const when =
        kind === "visit" && item.slot_at
          ? `${formatDate(locale, new Date(item.slot_at))}, ${formatTime(new Date(item.slot_at))}`
          : item.move_in_date
            ? tr("nyn.moveIn", { date: formatDayMonth(locale, item.move_in_date) })
            : "";
      return (
        <Row
          where={where}
          title={
            kind === "booking"
              ? requestToBookTitle(locale, item)
              : tr("nyn.request.visit", { name: item.first_name ?? "" })
          }
          urgent
          detail={
            <>
              {kind === "booking" && (
                <>
                  <span className="whitespace-nowrap">{tr("nyn.requestToBook")} ·</span>{" "}
                </>
              )}
              {item.deadline && (
                <span className="inline-block">
                  <Countdown until={item.deadline} locale={locale} labelKey="nyn.replyIn" />
                </span>
              )}
              {/* Each part stays whole (a reference never breaks); lines break between them. */}
              {[when, item.ref].filter(Boolean).map((x) => (
                <span key={x}>
                  {" "}
                  <span className="whitespace-nowrap">· {x}</span>
                </span>
              ))}
            </>
          }
        >
          <RequestReply
            kind={kind}
            id={item.id}
            locale={locale}
            holdHours={holdHours}
            accept={{
              id: item.id,
              firstName: item.first_name ?? "",
              occupation: item.occupation,
              sharing: item.sharing,
              ac: item.ac,
              attachedBath: item.attached_bath,
              rentPaise: item.rent_paise,
              moveInDate: item.move_in_date,
              bookingAmountPaise: item.booking_amount_paise,
            }}
          />
        </Row>
      );
    }
    case "visit_check":
      return (
        <Row
          where={where}
          title={tr("nyn.visitCheck", { name: item.first_name ?? "" })}
          urgent
          detail={[
            item.slot_at
              ? `${formatDate(locale, new Date(item.slot_at))}, ${formatTime(new Date(item.slot_at))}`
              : "",
            item.ref,
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <VisitCheck id={item.id} locale={locale} />
        </Row>
      );
    case "upi_payment": {
      // The UPI ID is never shown here; the UPI reference helps the owner find the payment in their UPI app.
      const amount = formatPaise(item.amount_paise ?? 0);
      const what = tr(`uo.what.${item.purpose ?? "rent"}` as MessageKey);
      return (
        <Row
          where={where}
          title={tr("uo.nyn.title", { name: item.first_name ?? "", what, amount })}
          detail={[
            item.ref,
            upiSaysPaid(locale, item.says_paid_at),
            item.upi_ref ? tr("uo.upiRef", { ref: item.upi_ref }) : tr("uo.noRef"),
            item.deadline && tr("uo.holdUntil", { when: formatDateTime(locale, item.deadline) }),
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {item.actions.includes("received") && (
            <UpiPaymentActions
              locale={locale}
              paymentId={item.id}
              operatorId={operatorId}
              payerName={item.first_name ?? ""}
              payerRef={item.ref ?? ""}
              amountPaise={item.amount_paise ?? 0}
            />
          )}
        </Row>
      );
    }
    case "upi_refund": {
      // Refund due (UPI booking amount holding no booking): on Today until recorded; owners only (the API decides).
      const days = item.days ?? 0;
      return (
        <Row
          where={where}
          title={tr("uo.due.title", {
            amount: formatPaise(item.amount_paise ?? 0),
            name: item.first_name ?? "",
          })}
          urgent={days >= 2}
          detail={[
            days <= 0
              ? tr("uo.due.today")
              : days === 1
                ? tr("uo.due.oneDay")
                : tr("uo.due.days", { days }),
            item.ref,
            item.escalated && tr("uo.due.escalated"),
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          {item.actions.includes("record_refund") && (
            <RefundForm
              locale={locale}
              paymentId={item.id}
              operatorId={operatorId}
              payerName={item.first_name ?? ""}
              amountPaise={item.amount_paise ?? 0}
              ready={["booking_cancelled", "no_bed_held"]}
              preset={item.refund_reason ?? undefined}
            />
          )}
        </Row>
      );
    }
    case "unpaid_rent":
      return (
        <Row
          where={where}
          title={tr("nyn.unpaid", { name: item.first_name ?? "" })}
          urgent={(item.days ?? 0) > 5}
          detail={tr("nyn.unpaidDetail", {
            amount: formatPaise(item.amount_paise ?? 0),
            room: item.room ?? "",
            date: item.unpaid_since ? formatDayMonth(locale, item.unpaid_since) : "",
          })}
        >
          {item.actions.includes("record_rent") && (
            <Link
              href={`/owner/payments?stay=${item.id}#record`}
              className={btn.primary}
              aria-label={`${tr("today.recordRent")} · ${item.first_name ?? ""}`}
            >
              {tr("today.recordRent")}
            </Link>
          )}
          {/* Remind: their own reminder on WhatsApp, next to Record rent (owner walk fixes 2026-12-07). */}
          {item.actions.includes("remind_all") && (
            <RemindButton
              stayId={item.id}
              label={tr("oc.res.remind")}
              ariaLabel={`${tr("oc.res.remind")} · ${item.first_name ?? ""}`}
              locale={locale}
              className={btn.secondary}
            />
          )}
        </Row>
      );
    case "task": {
      const task = item.task;
      if (!task) return null;
      const days = item.days ?? 0;
      const reason = taskReason(locale, task.reason_key, task.reason_params);
      const due =
        days <= 0
          ? tr("tasks.dueToday")
          : days === 1
            ? tr("nyn.overdueOne")
            : tr("nyn.overdueDays", { days });
      return (
        <Row
          where={where}
          title={taskTitle(locale, task)}
          urgent={days > 0}
          detail={[due, reason].filter(Boolean).join(" · ")}
        >
          {item.actions.includes("mark_done") && (
            <OpButton
              op={{ op: "task_done", taskId: item.id }}
              label={tr("nyn.done")}
              kind="secondary"
              locale={locale}
            />
          )}
        </Row>
      );
    }
    case "complaint":
      return (
        <Row
          where={where}
          title={tr(`cp.cat.${item.category}` as MessageKey)}
          urgent={(item.days ?? 0) >= 3}
          detail={[
            tr("oc.room", { label: item.room ?? "" }),
            item.ref,
            item.complaint_status && tr(`cp.status.${item.complaint_status}` as MessageKey),
            openFor(locale, item.days ?? 0),
          ]
            .filter(Boolean)
            .join(" · ")}
        >
          <Link
            href={`/owner/complaints/${item.id}`}
            className={item.actions.includes("assign") ? btn.primary : btn.secondary}
          >
            {tr(item.actions.includes("assign") ? "cp.assign" : "nyn.open")}
          </Link>
        </Row>
      );
    case "confirm_beds":
      return (
        <Row
          where={where}
          title={tr("nyn.confirmBeds")}
          detail={freshness ?? tr("nyn.confirmBedsHelp")}
        >
          <OpButton
            op={{ op: "confirm_vacancy", propertyId: item.property_id }}
            label={tr("oc.bedsUpToDate")}
            kind="secondary"
            done={tr("oc.confirmed")}
            locale={locale}
          />
        </Row>
      );
  }
}
