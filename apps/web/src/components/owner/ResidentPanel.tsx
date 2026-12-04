"use client";

import type { ResidentDetail } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDayMonth,
  formatPaise,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { ownerOp } from "@/app/owner/actions";
import { FileUpload } from "@/components/owner/FileUpload";
import { btn } from "@/components/owner/ui";

const KINDS = ["aadhaar_masked", "passport", "voter_id", "driving_licence", "pan"] as const;

/** Resident record (reads are audited by the API), police verification, masked ID upload. */
export function ResidentPanel({ d, locale }: { d: ResidentDetail; locale: Locale }) {
  const router = useRouter();
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("aadhaar_masked");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const r = d.resident;
  const row = (label: string, value: string | null | undefined) =>
    value ? (
      <div className="flex flex-col">
        <dt className="text-small text-ink-muted">{label}</dt>
        <dd>{value}</dd>
      </div>
    ) : null;

  return (
    <section
      aria-label={r.full_name}
      className="flex flex-col gap-4 rounded-card border border-line bg-surface p-4 sm:p-5"
    >
      <div>
        <b className="text-lead">{r.full_name}</b>
        <div className="text-small text-ink-muted">
          {tr("oc.room", { label: `${r.room_label} ${r.bed_label}` })} · {tr("moveIn")}{" "}
          {formatDayMonth(r.move_in_date)} · <span className="tabular-nums">{r.stay_ref}</span>
        </div>
      </div>
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {row(tr("oc.col.phone"), r.phone)}
        {row(tr("oc.col.rent"), formatPaise(r.rent_paise))}
        {row(tr("pendingRent"), formatPaise(r.pending_rent_paise))}
        {row(tr("oc.col.deposit"), formatPaise(r.deposit_held_paise))}
        {row(tr("oc.res.id"), `${d.id_type} · ${d.id_masked}`)}
        {row(tr("oc.res.address"), d.permanent_address)}
        {row(
          tr("oc.res.work"),
          [d.occupation, d.employer_or_institute].filter(Boolean).join(" · "),
        )}
        {row(tr("oc.res.emergency"), `${d.emergency_contact_name} · ${d.emergency_contact_phone}`)}
        {row(
          tr("oc.res.consent"),
          r.consent_method === "otp"
            ? tr("oc.res.consentOtp", {
                date: formatDayMonth(d.consent_at),
                version: d.consent_version,
              })
            : tr("oc.res.consentLegacy", { date: formatDayMonth(d.consent_at) }),
        )}
      </dl>
      <label className="flex flex-col gap-1">
        <span className="font-medium">{tr("oc.col.police")}</span>
        <select
          value={r.police_verification}
          disabled={pending}
          onChange={(e) =>
            start(async () => {
              const res = await ownerOp({
                op: "police",
                stayId: r.stay_id,
                status: e.target.value as "not_started" | "submitted" | "verified" | "rejected",
              });
              if (res.ok) router.refresh();
              else setError(errorMessage(locale, res.code));
            })
          }
          className="h-11 rounded-control border border-line-input bg-surface px-2"
        >
          {(["not_started", "submitted", "verified", "rejected"] as const).map((s) => (
            <option key={s} value={s}>
              {tr(`police.${s}`)}
            </option>
          ))}
        </select>
      </label>
      <div className="flex flex-col gap-2">
        <b>{tr("oc.res.idDocs")}</b>
        {d.id_documents.length === 0 ? (
          <p className="text-ink-muted">{tr("oc.res.noIdDocs")}</p>
        ) : (
          <ul className="flex flex-col gap-1">
            {d.id_documents.map((doc) => (
              <li key={doc.upload_id} className="flex items-center justify-between gap-2">
                <span>
                  {tr(`doc.${doc.doc_kind}` as MessageKey)} · {formatDayMonth(doc.created_at)}
                </span>
                <a
                  href={`/owner/files/${doc.upload_id}`}
                  target="_blank"
                  rel="noreferrer"
                  className="min-h-11 content-center"
                >
                  {tr("oc.res.viewFile")}
                </a>
              </li>
            ))}
          </ul>
        )}
        <label className="flex flex-col gap-1">
          <span className="font-medium">{tr("oc.res.docKind")}</span>
          <select
            value={kind}
            onChange={(e) => setKind(e.target.value as (typeof KINDS)[number])}
            className="h-11 rounded-control border border-line-input bg-surface px-2"
          >
            {KINDS.map((k) => (
              <option key={k} value={k}>
                {tr(`doc.${k}`)}
              </option>
            ))}
          </select>
        </label>
        <p className="text-small text-warn-text">{tr("oc.res.aadhaarRule")}</p>
        <FileUpload
          purpose="id_document"
          residentId={r.resident_id}
          docKind={kind}
          accept="application/pdf,image/jpeg,image/png"
          label={tr("oc.res.uploadId")}
          locale={locale}
          onUploaded={() => router.refresh()}
        />
      </div>
      {!r.move_out_date && (
        <div className="flex flex-wrap gap-2">
          <Link href={`/owner/move-out/${r.stay_id}`} className={btn.secondary}>
            {tr("oc.action.moveOut")}
          </Link>
        </div>
      )}
      {error && (
        <p role="alert" className="text-danger">
          {error}
        </p>
      )}
      <p className="text-small text-ink-muted">{tr("oc.res.logged")}</p>
    </section>
  );
}
