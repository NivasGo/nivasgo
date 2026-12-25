"use client";

import type { DocumentIn } from "@nivasgo/api-client";
import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ownerOp } from "@/app/owner/actions";
import { FileUpload } from "@/components/owner/FileUpload";
import { Alert, btn, input } from "@/components/owner/ui";
import { Select } from "@/components/ui/Select";
import { DateField } from "@/components/DateField";

export const DOC_TYPES = [
  "police_registration",
  "trade_licence",
  "fssai",
  "fire_noc",
  "building_approval",
  "labour_licence",
] as const satisfies readonly DocumentIn["doc_type"][];

/** Upload a licence or registration; it stays "Waiting for verification" until our team checks it. */
export function DocumentForm({
  locale,
  propertyId,
  initialType,
}: {
  locale: Locale;
  propertyId: string;
  initialType?: string;
}) {
  const tr = (k: MessageKey) => t(locale, k);
  const router = useRouter();
  const blank = {
    doc_type: initialType ?? "police_registration",
    doc_number: "",
    issued_on: "",
    expires_on: "",
  };
  const [f, setF] = useState(blank);
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const today = new Intl.DateTimeFormat("en-CA", { timeZone: "Asia/Kolkata" }).format(new Date());
  const lbl = "flex flex-col gap-1";

  return (
    <form
      key={formKey}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!uploadId) return;
        start(async () => {
          setMsg(null);
          const r = await ownerOp({
            op: "add_document",
            propertyId,
            body: {
              ...f,
              doc_number: f.doc_number.trim(),
              expires_on: f.expires_on || null,
              upload_id: uploadId,
            },
          });
          if (r.ok) {
            setMsg({ ok: true, text: tr("oc.comp.sent") });
            setF(blank);
            setUploadId(null);
            setFormKey(formKey + 1);
            router.refresh();
          } else setMsg({ ok: false, text: errorMessage(locale, r.code) });
        });
      }}
    >
      <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
        <label className={lbl}>
          <span className="font-medium">{tr("oc.comp.type")}</span>
          <Select
            value={f.doc_type}
            onChange={(v) => setF({ ...f, doc_type: v })}
            className={input}
            locale={locale}
            label={tr("oc.comp.type")}
            options={DOC_TYPES.map((d) => ({ value: d, label: tr(`check.${d}`) }))}
          />
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("oc.comp.number")}</span>
          <input
            value={f.doc_number}
            required
            minLength={3}
            maxLength={60}
            onChange={(e) => setF({ ...f, doc_number: e.target.value })}
            className={input}
          />
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("oc.comp.issued")}</span>
          <DateField
            locale={locale}
            required
            max={today}
            value={f.issued_on}
            onChange={(v) => setF({ ...f, issued_on: v })}
            className={input}
          />
        </label>
        <label className={lbl}>
          <span className="font-medium">{tr("oc.comp.expires")}</span>
          <DateField
            locale={locale}
            min={f.issued_on || undefined}
            value={f.expires_on}
            onChange={(v) => setF({ ...f, expires_on: v })}
            className={input}
          />
        </label>
      </div>
      <FileUpload
        purpose="compliance_doc"
        propertyId={propertyId}
        accept="application/pdf,image/jpeg,image/png"
        label={tr("oc.comp.file")}
        locale={locale}
        onUploaded={setUploadId}
      />
      {msg && <Alert tone={msg.ok ? "ok" : "error"}>{msg.text}</Alert>}
      <button type="submit" disabled={pending || !uploadId} className={`${btn.primary} self-start`}>
        {tr("oc.comp.submit")}
      </button>
    </form>
  );
}

/** The weekly CCTV check: camera counts plus a photo of the DVR screen. */
export function CctvForm({
  locale,
  propertyId,
  lastTotal,
}: {
  locale: Locale;
  propertyId: string;
  lastTotal?: number;
}) {
  const tr = (k: MessageKey) => t(locale, k);
  const router = useRouter();
  const [total, setTotal] = useState(lastTotal ? String(lastTotal) : "");
  const [working, setWorking] = useState(lastTotal ? String(lastTotal) : "");
  const [uploadId, setUploadId] = useState<string | null>(null);
  const [formKey, setFormKey] = useState(0);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  const [pending, start] = useTransition();
  const valid =
    Number(total) > 0 && Number(working) <= Number(total) && working !== "" && !!uploadId;
  return (
    <form
      key={formKey}
      className="flex flex-col gap-3"
      onSubmit={(e) => {
        e.preventDefault();
        if (!valid || !uploadId) return;
        start(async () => {
          setMsg(null);
          const r = await ownerOp({
            op: "cctv",
            propertyId,
            total: Number(total),
            working: Number(working),
            uploadId,
          });
          if (r.ok) {
            setMsg({ ok: true, text: tr("oc.comp.cctvSaved") });
            setUploadId(null);
            setFormKey(formKey + 1);
            router.refresh();
          } else setMsg({ ok: false, text: errorMessage(locale, r.code) });
        });
      }}
    >
      <p className="text-small text-ink-muted">{tr("oc.comp.cctvHelp")}</p>
      <div className="grid grid-cols-2 gap-3">
        <label className="flex flex-col gap-1">
          <span className="font-medium">{tr("oc.comp.cameras")}</span>
          <input
            inputMode="numeric"
            required
            value={total}
            onChange={(e) => setTotal(e.target.value.replace(/\D/g, ""))}
            className={input}
          />
        </label>
        <label className="flex flex-col gap-1">
          <span className="font-medium">{tr("oc.comp.working")}</span>
          <input
            inputMode="numeric"
            required
            value={working}
            onChange={(e) => setWorking(e.target.value.replace(/\D/g, ""))}
            className={input}
          />
        </label>
      </div>
      {Number(working) > Number(total) && (
        <p className="text-small text-danger">{tr("oc.comp.workingTooMany")}</p>
      )}
      <FileUpload
        purpose="cctv_photo"
        propertyId={propertyId}
        accept="image/jpeg,image/png"
        label={tr("oc.comp.dvrPhoto")}
        locale={locale}
        onUploaded={setUploadId}
      />
      {msg && <Alert tone={msg.ok ? "ok" : "error"}>{msg.text}</Alert>}
      <button type="submit" disabled={pending || !valid} className={`${btn.primary} self-start`}>
        {tr("oc.comp.submit")}
      </button>
    </form>
  );
}
