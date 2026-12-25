"use client";

import type { OnlinePayments, PaymentRow, ResidentRow } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDayMonth,
  formatPaise,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ownerOp, type OwnerOp } from "@/app/owner/actions";
import { Select } from "@/components/ui/Select";
import { Alert, Card, btn, input } from "@/components/owner/ui";

const ENTRY: Record<PaymentRow["entry_type"], MessageKey> = {
  payment: "entry.payment",
  deposit_received: "entry.deposit_received",
  deposit_refund: "entry.deposit_refund",
  reversal: "entry.reversal",
};

/** Payments (docs/design/screens/owner/Payments.dc.html): pending rent with pay links, recording
 *  payments by hand, receipts, and reversals with a reason. */
export function PaymentsBoard({
  locale,
  online,
  residents,
  payments,
  isOwner,
  total,
  stay,
  electricity = {},
}: {
  locale: Locale;
  online: OnlinePayments;
  residents: ResidentRow[];
  payments: PaymentRow[];
  isOwner: boolean;
  /** Pending rent of the whole property, from the API (the dashboard), never summed here. */
  total: number;
  /** Record rent for this resident first (Today's "Record rent" on a resident who hasn't paid). */
  stay?: string;
  /** The electricity part of each resident's Pending rent (stay id -> paise), from the API. */
  electricity?: Record<string, number>;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const run = (op: OwnerOp, done: string) =>
    start(async () => {
      setMsg(null);
      const r = await ownerOp(op);
      setMsg(r.ok ? { ok: true, text: done } : { ok: false, text: errorMessage(locale, r.code) });
      if (r.ok) router.refresh();
    });
  const current = residents.filter((r) => !r.move_out_date);
  const owing = current
    .filter((r) => r.pending_rent_paise > 0)
    .sort((a, b) => b.pending_rent_paise - a.pending_rent_paise);
  const first = (name: string) => name.split(" ")[0] ?? name;

  // Phones: "Record a payment" comes first (it is what the page is opened for); wide screens keep online
  // payments on top and pending rent next to the form. DOM order = phone order; `order` places them on xl.
  return (
    <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
      {msg && (
        <div className="xl:order-first xl:col-span-2">
          <Alert tone={msg.ok ? "ok" : "error"}>{msg.text}</Alert>
        </div>
      )}
      <div className="xl:order-3">
        <RecordPayment
          locale={locale}
          owing={owing}
          first={stay}
          pending={pending}
          run={run}
          key={owing.map((r) => `${r.stay_id}:${r.pending_rent_paise}`).join(",")}
        />
      </div>
      <div className="xl:order-1 xl:col-span-2">
        <Card title={tr("oc.pay.online")} icon="card">
          {online.available ? (
            <p className="text-available">✓ {tr("oc.pay.onlineOn")}</p>
          ) : (
            <p className="text-warn-text">
              {tr(
                online.reason === "account_pending" ? "oc.pay.accountPending" : "oc.pay.onlineOff",
              )}
            </p>
          )}
        </Card>
      </div>

      <div className="xl:order-2">
        <Card title={tr("pendingRent")} icon="rupee">
          {owing.length === 0 ? (
            <p className="text-ink-muted">{tr("oc.pay.empty")}</p>
          ) : (
            <>
              <p className="font-semibold">
                {tr("oc.pay.total", { amount: formatPaise(total), count: owing.length })}
              </p>
              <ul className="flex flex-col divide-y divide-line">
                {owing.map((r) => (
                  <li
                    key={r.stay_id}
                    className="flex flex-wrap items-center justify-between gap-2 py-2"
                  >
                    <span>
                      {tr("oc.room", { label: `${r.room_label} ${r.bed_label}` })} · {r.full_name}
                      <b className="ms-2 text-danger">{formatPaise(r.pending_rent_paise)}</b>
                      {(electricity[r.stay_id] ?? 0) > 0 && (
                        <span className="block text-small text-ink-muted">
                          {tr("oc.pay.inclElectricity", {
                            amount: formatPaise(electricity[r.stay_id] ?? 0),
                          })}
                        </span>
                      )}
                    </span>
                    {online.available && (
                      <button
                        type="button"
                        disabled={pending}
                        className={btn.secondary}
                        onClick={() =>
                          run(
                            { op: "send_link", stayId: r.stay_id, purpose: "rent" },
                            tr("oc.pay.linkSent", { name: first(r.full_name) }),
                          )
                        }
                      >
                        {tr("oc.pay.sendLink")}
                      </button>
                    )}
                  </li>
                ))}
              </ul>
            </>
          )}
        </Card>
      </div>

      <div className="xl:order-4 xl:col-span-2">
        <Card title={tr("oc.pay.recent")} icon="list">
          {payments.length === 0 ? (
            <p className="text-ink-muted">{tr("oc.pay.noneYet")}</p>
          ) : (
            <ul className="flex flex-col divide-y divide-line">
              {payments.map((p) => (
                <PaymentItem
                  key={p.ledger_entry_id}
                  locale={locale}
                  p={p}
                  isOwner={isOwner}
                  pending={pending}
                  run={run}
                />
              ))}
            </ul>
          )}
        </Card>
      </div>
    </div>
  );
}

function PaymentItem({
  locale,
  p,
  isOwner,
  pending,
  run,
}: {
  locale: Locale;
  p: PaymentRow;
  isOwner: boolean;
  pending: boolean;
  run: (op: OwnerOp, done: string) => void;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const [reversing, setReversing] = useState(false);
  const [reason, setReason] = useState("");
  const sign = p.entry_type === "deposit_refund" || p.entry_type === "reversal" ? "− " : "";
  return (
    <li className="flex flex-col gap-2 py-2">
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span className={p.reversed ? "text-ink-muted line-through" : ""}>
          <b>
            {sign}
            {formatPaise(p.amount_paise)}
          </b>{" "}
          · {tr(ENTRY[p.entry_type])} · {p.resident} ·{" "}
          {tr("oc.room", { label: `${p.room} ${p.bed}` })}
          <span className="block text-small text-ink-muted">
            {formatDayMonth(locale, p.created_at)} ·{" "}
            {p.online ? tr("oc.pay.viaOnline") : tr("oc.pay.byHand")}
            {p.method ? ` · ${tr(`method.${p.method}` as MessageKey)}` : ""}
            {p.reason ? ` · ${p.reason}` : ""}
            {p.payment_ref ? ` · ${p.payment_ref}` : ""}
          </span>
        </span>
        <span className="flex flex-wrap items-center gap-2">
          {p.document_number && (
            <a
              href={`/owner/documents/${p.ledger_entry_id}?language=${locale}`}
              className="flex min-h-11 items-center text-ink underline"
            >
              {tr("oc.pay.receipt", { number: p.document_number })}
            </a>
          )}
          {isOwner && !p.reversed && p.entry_type !== "reversal" && !p.online && !reversing && (
            <button type="button" className={btn.secondary} onClick={() => setReversing(true)}>
              {tr("oc.pay.reverse")}
            </button>
          )}
        </span>
      </div>
      {reversing && (
        <form
          className="flex flex-wrap items-end gap-2"
          onSubmit={(e) => {
            e.preventDefault();
            run(
              { op: "reverse", entryId: p.ledger_entry_id, reason: reason.trim() },
              tr("oc.pay.reversed"),
            );
            setReversing(false);
          }}
        >
          <label className="flex min-w-0 flex-1 flex-col gap-1">
            <span className="font-medium">{tr("oc.pay.reverseReason")}</span>
            <input
              value={reason}
              required
              minLength={5}
              maxLength={200}
              onChange={(e) => setReason(e.target.value)}
              className={input}
            />
          </label>
          <button
            type="submit"
            disabled={pending || reason.trim().length < 5}
            className={btn.danger}
          >
            {tr("oc.pay.reverse")}
          </button>
          <button type="button" className={btn.secondary} onClick={() => setReversing(false)}>
            {tr("action.cancel")}
          </button>
        </form>
      )}
    </li>
  );
}

/** Whole rupees of what a resident owes, for the amount box (rupees only; a paise remainder is left out). */
const owedRupees = (r: ResidentRow | undefined) =>
  r ? String(Math.floor(r.pending_rent_paise / 100)) : "";

/**
 * Record a payment received by hand: only residents who still owe are listed (most owed first), and the
 * amount starts at what the chosen resident owes. Nobody owing: says so instead of an empty form.
 */
function RecordPayment({
  locale,
  owing,
  first,
  pending,
  run,
}: {
  locale: Locale;
  owing: ResidentRow[];
  first?: string;
  pending: boolean;
  run: (op: OwnerOp, done: string) => void;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const start = owing.find((r) => r.stay_id === first) ?? owing[0];
  const [stayId, setStayId] = useState(start?.stay_id ?? "");
  const [rupees, setRupees] = useState(owedRupees(start));
  const [method, setMethod] = useState<"upi" | "cash" | "bank" | "card">("upi");
  const [ref, setRef] = useState("");
  if (owing.length === 0)
    return (
      <Card title={tr("oc.pay.record")} id="record" icon="wallet">
        <p className="text-ink-muted">{tr("oc.pay.nobodyOwes")}</p>
      </Card>
    );
  return (
    <Card title={tr("oc.pay.record")} id="record" icon="wallet">
      <form
        className="flex flex-col gap-3"
        onSubmit={(e) => {
          e.preventDefault();
          run(
            {
              op: "record_payment",
              stayId,
              amountPaise: Number(rupees) * 100,
              method,
              ref: ref.trim() || null,
            },
            tr("oc.pay.recorded"),
          );
          setRef("");
        }}
      >
        <label className="flex flex-col gap-1">
          <span className="font-medium">{tr("resident")}</span>
          <Select
            value={stayId}
            onChange={(v) => {
              setStayId(v);
              setRupees(owedRupees(owing.find((r) => r.stay_id === v)));
            }}
            className={input}
            locale={locale}
            label={tr("resident")}
            options={owing.map((r) => ({
              value: r.stay_id,
              label: `${r.room_label} ${r.bed_label} · ${r.full_name} · ${tr("oc.pay.owes", { amount: formatPaise(r.pending_rent_paise) })}`,
            }))}
          />
        </label>
        <div className="grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="flex flex-col gap-1">
            <span className="font-medium">{tr("oc.mo.amount")}</span>
            <input
              inputMode="numeric"
              required
              value={rupees}
              onChange={(e) => setRupees(e.target.value.replace(/\D/g, ""))}
              className={input}
            />
          </label>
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
        </div>
        <label className="flex flex-col gap-1">
          <span className="font-medium">{tr("oc.mi.ref")}</span>
          <input
            value={ref}
            maxLength={80}
            onChange={(e) => setRef(e.target.value)}
            className={input}
          />
          <span className="text-small text-ink-muted">{tr("oc.pay.refHelp")}</span>
        </label>
        <button
          type="submit"
          disabled={pending || !rupees || Number(rupees) < 1}
          className={`${btn.brand} self-start`}
        >
          {tr("oc.pay.recordButton")}
        </button>
      </form>
    </Card>
  );
}
