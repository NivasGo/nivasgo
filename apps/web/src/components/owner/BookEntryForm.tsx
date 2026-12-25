"use client";

import { formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRef, useState, useTransition } from "react";
import { FileUpload } from "@/components/owner/FileUpload";
import { Select } from "@/components/ui/Select";
import { btn, input } from "@/components/owner/ui";
import { DateField } from "@/components/DateField";

export type CategoryOption = { id: string; label: string };

/**
 * Add income or an expense (docs/adr/0032): amount, category, how it was paid, date, who to/from, note and an
 * optional receipt photo (private upload, EXIF stripped by the API). The form posts to a server action.
 */
export function BookEntryForm({
  locale,
  direction,
  action,
  properties,
  propertyId,
  categories,
  today,
}: {
  locale: Locale;
  direction: "in" | "out";
  action: (f: FormData) => Promise<{ cashWouldBe: number } | void>;
  properties: { id: string; name: string }[];
  propertyId: string;
  categories: CategoryOption[];
  today: string;
}) {
  const [property, setProperty] = useState(propertyId);
  const [receipt, setReceipt] = useState("");
  const [method, setMethod] = useState<"cash" | "upi" | "bank" | "card">("cash");
  // Cash would go below ₹0 (Srini's blocker 2026-12-06): ask before saving, never silently.
  const [cashWouldBe, setCashWouldBe] = useState<number | null>(null);
  const [confirm, setConfirm] = useState(false);
  const form = useRef<HTMLFormElement>(null);
  const [, startTransition] = useTransition();
  const out = direction === "out";
  return (
    <form
      ref={form}
      // onSubmit, not a form action: React resets a form after its action returns, and the warning must keep
      // what was typed so "Save anyway" sends the same entry again.
      onSubmit={(e) => {
        e.preventDefault();
        const f = new FormData(e.currentTarget);
        startTransition(async () => {
          const r = await action(f);
          setConfirm(false);
          setCashWouldBe(r ? r.cashWouldBe : null);
        });
      }}
      className="flex flex-col gap-4"
    >
      <input type="hidden" name="direction" value={direction} />
      <input type="hidden" name="confirm_negative_cash" value={confirm ? "1" : ""} />
      <input type="hidden" name="receipt_upload_id" value={receipt} />
      {properties.length > 1 ? (
        <label className="flex flex-col gap-1">
          <span className="font-medium">{t(locale, "book.form.property")}</span>
          <Select
            name="property_id"
            value={property}
            onChange={(v) => {
              setProperty(v);
              setReceipt("");
            }}
            className={input}
            locale={locale}
            label={t(locale, "book.form.property")}
            options={properties.map((p) => ({ value: p.id, label: p.name }))}
          />
        </label>
      ) : (
        <input type="hidden" name="property_id" value={property} />
      )}
      <label className="flex flex-col gap-1">
        <span className="font-medium">{t(locale, "book.form.amount")}</span>
        <input
          name="amount"
          required
          inputMode="decimal"
          pattern="[0-9,]{1,12}(\.[0-9]{1,2})?"
          autoComplete="off"
          className={`${input} tabular-nums`}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{t(locale, "book.form.category")}</span>
        <Select
          name="category_id"
          required
          className={input}
          defaultValue={categories[0]?.id}
          locale={locale}
          label={t(locale, "book.form.category")}
          options={categories.map((c) => ({ value: c.id, label: c.label }))}
        />
      </label>
      <fieldset className="flex flex-col gap-1">
        <legend className="font-medium">
          {t(locale, out ? "book.form.paidBy" : "book.form.receivedBy")}
        </legend>
        <div className="flex flex-wrap gap-x-4">
          {(["cash", "upi", "bank", "card"] as const).map((m) => (
            <label key={m} className="flex min-h-11 items-center gap-2">
              <input
                type="radio"
                name="method"
                value={m}
                checked={method === m}
                onChange={() => {
                  setMethod(m);
                  setCashWouldBe(null);
                }}
                className="size-5"
              />
              {t(locale, `method.${m}` as MessageKey)}
            </label>
          ))}
        </div>
      </fieldset>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{t(locale, "book.form.date")}</span>
        <DateField
          locale={locale}
          name="entry_date"
          defaultValue={today}
          max={today}
          className={`${input} sm:w-48`}
        />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">
          {t(locale, out ? "book.form.paidTo" : "book.form.receivedFrom")}
        </span>
        <input name="vendor" maxLength={80} autoComplete="off" className={input} />
      </label>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{t(locale, "book.form.note")}</span>
        <textarea
          name="note"
          maxLength={500}
          rows={2}
          className="w-full rounded-control border border-line-input bg-surface px-3 py-2"
        />
      </label>
      {out && (
        <FileUpload
          key={property}
          purpose="receipt_photo"
          propertyId={property}
          accept="image/jpeg,image/png,image/webp"
          label={t(locale, "book.form.receipt")}
          locale={locale}
          onUploaded={(id) => setReceipt(id)}
        />
      )}
      {cashWouldBe !== null && (
        <div
          role="alert"
          className="flex flex-col gap-3 rounded-card bg-warn-bg p-4 text-warn-text"
        >
          <p className="font-semibold">
            {t(locale, "book.cashNegative", { amount: `−${formatPaise(Math.abs(cashWouldBe))}` })}
          </p>
          <div className="flex flex-wrap gap-2">
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setMethod("upi");
                setCashWouldBe(null);
              }}
            >
              {t(locale, "book.cashNegative.useUpi")}
            </button>
            <button
              type="button"
              className={btn.secondary}
              onClick={() => {
                setConfirm(true);
                // The hidden confirm field must render before the form is sent again.
                setTimeout(() => form.current?.requestSubmit(), 0);
              }}
            >
              {t(locale, "book.cashNegative.saveAnyway")}
            </button>
          </div>
        </div>
      )}
      <button type="submit" className={`${btn.primary} self-start`}>
        {t(locale, out ? "book.form.saveExpense" : "book.form.saveIncome")}
      </button>
    </form>
  );
}
