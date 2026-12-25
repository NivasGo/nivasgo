"use client";

import { errorMessage, formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { moveOutAction, moveOutPreviewAction } from "@/app/owner/actions";
import { FileUpload } from "@/components/owner/FileUpload";
import { Alert, btn, input } from "@/components/owner/ui";
import { Select } from "@/components/ui/Select";
import { DateField } from "@/components/DateField";

type Row = { key: number; reason: string; rupees: string; uploadId?: string };

/** Move-out and deposit refund (docs/design/screens/owner/Checkout.dc.html). */
export function MoveOutForm({
  locale,
  stayId,
  propertyId,
  name,
  heldPaise,
  pendingPaise: pendingToday,
  onlineMaxPaise,
  today,
}: {
  locale: Locale;
  stayId: string;
  propertyId: string;
  name: string;
  heldPaise: number;
  /** Pending rent if moved out today, the last period prorated (the API's move-out preview). */
  pendingPaise: number;
  /** How much can go back online (the deposit paid through the gateway); 0 when it can't. */
  onlineMaxPaise: number;
  today: string;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const [rows, setRows] = useState<Row[]>([]);
  const [seq, setSeq] = useState(1);
  const [method, setMethod] = useState<"online" | "upi" | "cash" | "bank">(
    onlineMaxPaise > 0 && heldPaise <= onlineMaxPaise ? "online" : "upi",
  );
  const [ref, setRef] = useState("");
  const [date, setDate] = useState(today);
  const [pendingPaise, setPendingPaise] = useState(pendingToday);
  const chooseDate = (v: string) => {
    setDate(v);
    if (v)
      void moveOutPreviewAction(stayId, v).then(
        (r) => r.ok && r.data !== undefined && setPendingPaise(r.data),
      );
  };
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const deducted = rows.reduce((sum, r) => sum + Math.round(Number(r.rupees || 0) * 100), 0);
  const refund = heldPaise - deducted;
  const canOnline = refund > 0 && refund <= onlineMaxPaise;
  const how = method === "online" && !canOnline ? "upi" : method;
  const valid =
    refund >= 0 && rows.every((r) => r.reason.trim().length >= 5 && Number(r.rupees) > 0);
  const update = (key: number, patch: Partial<Row>) =>
    setRows(rows.map((r) => (r.key === key ? { ...r, ...patch } : r)));

  const submit = () =>
    start(async () => {
      setError(null);
      const r = await moveOutAction(stayId, {
        move_out_date: date,
        deductions: rows.map((x) => ({
          amount_paise: Math.round(Number(x.rupees) * 100),
          reason: x.reason.trim(),
          evidence_upload_id: x.uploadId ?? null,
        })),
        refund_paise: refund,
        refund_method: refund > 0 ? how : null,
        refund_ref: how === "online" ? null : ref || null,
      });
      if (r.ok) router.push("/owner/beds?moved_out=1");
      else setError(errorMessage(locale, r.code));
    });

  return (
    <form
      className="flex flex-col gap-4 xl:flex-row xl:items-start"
      onSubmit={(e) => {
        e.preventDefault();
        if (valid) submit();
      }}
    >
      <section
        aria-labelledby="ded"
        className="flex flex-1 flex-col gap-3 rounded-panel bg-surface-subtle p-4 sm:p-6"
      >
        <h2 id="ded" className="type-h3">
          {tr("oc.mo.deductions")}
        </h2>
        <p className="text-ink-muted">{tr("oc.mo.deductionsHelp")}</p>
        {pendingPaise > 0 && (
          <Alert tone="warn">
            {tr("oc.mo.pendingNote", { amount: formatPaise(pendingPaise) })}
          </Alert>
        )}
        {rows.map((r) => (
          <div key={r.key} className="flex flex-col gap-2 rounded-card bg-surface p-3">
            <div className="grid grid-cols-1 gap-2 sm:grid-cols-[1fr_10rem]">
              <label className="flex flex-col gap-1">
                <span className="font-medium">{tr("oc.mo.reason")}</span>
                <input
                  value={r.reason}
                  minLength={5}
                  maxLength={200}
                  required
                  onChange={(e) => update(r.key, { reason: e.target.value })}
                  className={input}
                />
              </label>
              <label className="flex flex-col gap-1">
                <span className="font-medium">{tr("oc.mo.amount")}</span>
                <input
                  value={r.rupees}
                  inputMode="numeric"
                  required
                  onChange={(e) => update(r.key, { rupees: e.target.value.replace(/\D/g, "") })}
                  className={input}
                />
              </label>
            </div>
            <FileUpload
              purpose="deduction_photo"
              propertyId={propertyId}
              accept="image/jpeg,image/png"
              label={tr("oc.mo.photo")}
              locale={locale}
              onUploaded={(uploadId) => update(r.key, { uploadId })}
            />
            <button
              type="button"
              onClick={() => setRows(rows.filter((x) => x.key !== r.key))}
              className={`${btn.secondary} self-start`}
            >
              {tr("oc.mo.remove")}
            </button>
          </div>
        ))}
        <button
          type="button"
          onClick={() => {
            setRows([...rows, { key: seq, reason: "", rupees: "" }]);
            setSeq(seq + 1);
          }}
          className={`${btn.secondary} self-start`}
        >
          {tr("oc.mo.addDeduction")}
        </button>
      </section>
      <aside
        aria-labelledby="set"
        className="flex flex-col gap-3 rounded-panel bg-surface-subtle p-4 sm:p-6 xl:w-[22.5rem]"
      >
        <h2 id="set" className="type-h3">
          {tr("oc.mo.settlement")}
        </h2>
        <dl className="flex flex-col gap-2">
          <div className="flex justify-between">
            <dt>{tr("oc.mo.held")}</dt>
            <dd className="font-semibold">{formatPaise(heldPaise)}</dd>
          </div>
          <div className="flex justify-between">
            <dt>{tr("oc.mo.deducted")}</dt>
            <dd className="font-semibold">− {formatPaise(deducted)}</dd>
          </div>
          <div className="flex justify-between border-t border-line pt-2 text-body">
            <dt>{tr("oc.mo.refund", { name })}</dt>
            <dd className="font-semibold">{formatPaise(Math.max(0, refund))}</dd>
          </div>
        </dl>
        {refund >= 0 ? (
          <Alert tone="ok">{tr("oc.mo.balanced")}</Alert>
        ) : (
          <Alert tone="error">{tr("oc.mo.unbalanced")}</Alert>
        )}
        {refund > 0 && (
          <>
            <label className="flex flex-col gap-1">
              <span className="font-medium">{tr("oc.mo.refundBy")}</span>
              <Select
                value={how}
                onChange={(v) => setMethod(v as typeof method)}
                className={input}
                locale={locale}
                label={tr("oc.mo.refundBy")}
                options={[
                  ...(canOnline ? [{ value: "online", label: tr("oc.mo.online") }] : []),
                  ...(["upi", "cash", "bank"] as const).map((m) => ({
                    value: m,
                    label: tr(`method.${m}`),
                  })),
                ]}
              />
            </label>
            {onlineMaxPaise > 0 && !canOnline && (
              <p className="text-small text-ink-muted">
                {tr("oc.mo.onlineUpTo", { amount: formatPaise(onlineMaxPaise) })}
              </p>
            )}
            {how === "online" ? (
              <p className="text-small text-ink-muted">{tr("oc.mo.onlineNote", { name })}</p>
            ) : (
              <label className="flex flex-col gap-1">
                <span className="font-medium">{tr("oc.mi.ref")}</span>
                <input
                  value={ref}
                  maxLength={80}
                  onChange={(e) => setRef(e.target.value)}
                  className={input}
                />
              </label>
            )}
          </>
        )}
        <label className="flex flex-col gap-1">
          <span className="font-medium">{tr("oc.mo.date")}</span>
          <DateField
            locale={locale}
            value={date}
            max={today}
            onChange={chooseDate}
            className={input}
            required
          />
        </label>
        <button type="submit" disabled={!valid || pending} className={btn.primary}>
          {tr("oc.mo.submit")}
        </button>
        <p className="text-small text-ink-muted">{tr("oc.mo.after")}</p>
        {error && (
          <p role="alert" className="text-danger">
            {error}
          </p>
        )}
      </aside>
    </form>
  );
}
