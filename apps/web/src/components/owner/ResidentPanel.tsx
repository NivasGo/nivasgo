"use client";

import type { ResidentDetail, StayMeter } from "@nivasgo/api-client";
import {
  errorMessage,
  formatDayMonth,
  formatPaise,
  localeNames,
  t,
  type Locale,
  type MessageKey,
} from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { Fragment, useState, useTransition } from "react";
import { ownerOp, recordPaperConsentAction } from "@/app/owner/actions";
import { FileUpload } from "@/components/owner/FileUpload";
import { MeterCard, MeterCardError } from "@/components/owner/MeterCard";
import { ResidentInvite } from "@/components/owner/ResidentInvite";
import { Select } from "@/components/ui/Select";
import { StatusPill, btn } from "@/components/owner/ui";

const KINDS = ["aadhaar_masked", "passport", "voter_id", "driving_licence", "pan"] as const;

/** The label of a resident's ID type (en/te), never the raw value ("aadhaar"). */
export function idTypeKey(idType: string): MessageKey {
  return (idType === "aadhaar" ? "id.aadhaar" : `doc.${idType}`) as MessageKey;
}

/** After move-out: the final settlement from the API (one place adds it up) and its statement PDF. */
function Settlement({
  s,
  stayId,
  locale,
}: {
  s: NonNullable<ResidentDetail["settlement"]>;
  stayId: string;
  locale: Locale;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const line = (label: string, value: string, tone = "") => (
    <div className="flex items-baseline justify-between gap-3">
      <dt className="min-w-0 break-words">{label}</dt>
      <dd className={`shrink-0 tabular-nums ${tone}`}>{value}</dd>
    </div>
  );
  const refundLabel = s.refund_method
    ? `${tr("oc.set.refund")} · ${tr(`method.${s.refund_method}` as MessageKey)}`
    : tr("oc.set.refund");
  return (
    <section
      aria-labelledby={`settlement-${stayId}`}
      className="flex flex-col gap-3 rounded-panel bg-surface-subtle p-4 sm:p-6"
    >
      <h2 id={`settlement-${stayId}`} className="type-h3">
        {tr("oc.set.title")}
      </h2>
      <dl className="flex flex-col gap-2">
        {line(tr("oc.set.rentCharged"), formatPaise(s.rent_charged_paise))}
        {line(tr("oc.set.rentPaid"), formatPaise(s.rent_paid_paise))}
        {s.rent_credits.map((c) => (
          <Fragment key={c.period_start}>
            {line(
              tr("oc.set.credit", {
                from: formatDayMonth(locale, c.period_start),
                to: formatDayMonth(locale, c.period_end),
                stayed: c.days_stayed,
                days: c.days_charged,
              }),
              formatPaise(c.amount_paise),
            )}
          </Fragment>
        ))}
        {line(
          tr("pendingRent"),
          formatPaise(s.pending_rent_paise),
          s.pending_rent_paise > 0 ? "font-semibold text-danger" : "font-semibold",
        )}
        {s.rent_paid_ahead_paise > 0 &&
          line(tr("oc.set.paidAhead"), formatPaise(s.rent_paid_ahead_paise))}
      </dl>
      <p className="text-small text-ink-muted">
        {s.pending_rent_paise > 0
          ? tr("oc.set.pendingNote")
          : s.rent_paid_ahead_paise > 0
            ? tr("oc.set.paidAheadNote")
            : tr("oc.set.rentSettled")}
      </p>
      <dl className="flex flex-col gap-2 border-t border-line pt-3">
        {line(tr("oc.mo.held"), formatPaise(s.deposit_held_paise))}
        {s.deductions.length === 0
          ? line(tr("oc.set.noDeductions"), formatPaise(0))
          : s.deductions.map((d, i) => (
              <div key={i}>
                {line(
                  tr("oc.set.deduction", { reason: d.reason }),
                  `− ${formatPaise(d.amount_paise)}`,
                )}
              </div>
            ))}
        {line(refundLabel, formatPaise(s.refund_paise), "font-semibold")}
      </dl>
      <p className={`text-small ${s.balanced ? "text-available" : "text-danger"}`}>
        {s.balanced ? tr("oc.mo.balanced") : tr("oc.set.unbalanced")}
      </p>
      <div className="flex flex-col gap-2">
        <b>{tr("oc.set.statement")}</b>
        <div className="flex flex-wrap gap-2">
          <a className={btn.secondary} href={`/owner/documents/settlement/${stayId}?language=en`}>
            {tr("oc.set.pdfEn")}
          </a>
          <a className={btn.secondary} href={`/owner/documents/settlement/${stayId}?language=te`}>
            {tr("oc.set.pdfTe")}
          </a>
        </div>
      </div>
    </section>
  );
}

/** Resident record (reads are audited by the API), police verification, masked ID upload. */
export function ResidentPanel({
  d,
  locale,
  property,
  propertyId,
  meter,
  meterNames = [],
}: {
  d: ResidentDetail;
  locale: Locale;
  /** The property's name, for the invite message. */
  property: string;
  /** The property the stay is in: a paper consent form is uploaded for it. */
  propertyId: string;
  /** This month's meter reading: the card (metered property, current resident), an error line, or nothing. */
  meter?: StayMeter | "error" | null;
  /** First names of the residents the room meter charges. */
  meterNames?: string[];
}) {
  const router = useRouter();
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const [kind, setKind] = useState<(typeof KINDS)[number]>("aadhaar_masked");
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const r = d.resident;
  const consentPending = r.consent_method === "pending";
  const consentText = (): string => {
    const v = {
      date: d.consent_at ? formatDayMonth(locale, d.consent_at) : "",
      version: d.consent_version ?? "",
    };
    switch (r.consent_method) {
      case "otp":
        return tr("oc.res.consentOtp", v);
      case "paper":
        return tr("oc.res.consentPaper", v);
      case "invite_link":
        return tr("oc.res.consentInvite", v);
      case "legacy":
        return tr("oc.res.consentLegacy", v);
      default:
        return tr("oc.res.consentPending");
    }
  };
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
      className="flex flex-col gap-4 rounded-panel bg-surface-subtle p-4 sm:p-6"
    >
      <div>
        <b className="text-lead">{r.full_name}</b>
        <div className="text-small text-ink-muted">
          {tr("oc.room", { label: `${r.room_label} ${r.bed_label}` })} · {tr("moveIn")}{" "}
          {formatDayMonth(locale, r.move_in_date)}
          {r.move_out_date &&
            ` · ${tr("oc.set.movedOut", { date: formatDayMonth(locale, r.move_out_date) })}`}{" "}
          · <span className="tabular-nums">{r.stay_ref}</span>
        </div>
      </div>
      {consentPending && (
        <div
          data-testid="consent-pending"
          className="flex flex-col gap-2 rounded-card border border-line bg-surface p-4"
        >
          <div>
            <StatusPill tone="pending">{tr("oc.res.consentPendingPill")}</StatusPill>
          </div>
          <p>{tr("oc.res.consentPending")}</p>
          <FileUpload
            purpose="consent_form"
            propertyId={propertyId}
            accept="image/jpeg,image/png,application/pdf"
            label={tr("oc.res.recordPaper")}
            locale={locale}
            onUploaded={(uploadId) =>
              start(async () => {
                setError(null);
                const res = await recordPaperConsentAction(r.stay_id, uploadId);
                if (res.ok) router.refresh();
                else setError(errorMessage(locale, res.code));
              })
            }
          />
        </div>
      )}
      {!r.move_out_date && (
        <ResidentInvite
          stayId={r.stay_id}
          name={r.full_name}
          property={property}
          locale={locale}
          consentPending={consentPending}
        />
      )}
      {!r.move_out_date &&
        (meter === "error" ? (
          <MeterCardError locale={locale} />
        ) : (
          meter?.metered && (
            <MeterCard
              meter={meter}
              stayId={r.stay_id}
              firstName={r.full_name.split(" ")[0] ?? ""}
              meterNames={meterNames}
              locale={locale}
            />
          )
        ))}
      {d.settlement && <Settlement s={d.settlement} stayId={r.stay_id} locale={locale} />}
      <dl className="grid grid-cols-1 gap-3 sm:grid-cols-2">
        {row(tr("oc.col.phone"), r.phone)}
        {row(tr("oc.col.rent"), formatPaise(r.rent_paise))}
        {/* After move-out these live in the settlement above (a ₹0 "deposit held" would mislead). */}
        {!d.settlement && row(tr("pendingRent"), formatPaise(Math.max(0, r.pending_rent_paise)))}
        {!d.settlement && row(tr("oc.col.deposit"), formatPaise(r.deposit_held_paise))}
        {row(tr("oc.res.id"), `${tr(idTypeKey(d.id_type))} · ${d.id_masked}`)}
        {row(tr("oc.res.address"), d.permanent_address)}
        {row(
          tr("oc.res.work"),
          [d.occupation, d.employer_or_institute].filter(Boolean).join(" · "),
        )}
        {row(tr("oc.res.emergency"), `${d.emergency_contact_name} · ${d.emergency_contact_phone}`)}
        {!consentPending && row(tr("oc.res.consent"), consentText())}
        {!consentPending &&
          d.consent_language &&
          row(
            tr("oc.res.consentLanguage"),
            localeNames[d.consent_language as Locale] ?? d.consent_language,
          )}
      </dl>
      {d.consent_upload_id && (
        <a
          href={`/owner/files/${d.consent_upload_id}`}
          target="_blank"
          rel="noreferrer"
          className="min-h-11 content-center self-start"
        >
          {tr("oc.res.viewForm")}
        </a>
      )}
      <label className="flex flex-col gap-1">
        <span className="font-medium">{tr("oc.col.police")}</span>
        <Select
          value={r.police_verification}
          disabled={pending}
          locale={locale}
          label={tr("oc.col.police")}
          onChange={(v) =>
            start(async () => {
              const res = await ownerOp({
                op: "police",
                stayId: r.stay_id,
                status: v as "not_started" | "submitted" | "verified" | "rejected",
              });
              if (res.ok) router.refresh();
              else setError(errorMessage(locale, res.code));
            })
          }
          className="h-11 w-full rounded-control border border-line-input bg-surface px-2"
          options={(["not_started", "submitted", "verified", "rejected"] as const).map((s) => ({
            value: s,
            label: tr(`police.${s}`),
          }))}
        />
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
                  {tr(`doc.${doc.doc_kind}` as MessageKey)} ·{" "}
                  {formatDayMonth(locale, doc.created_at)}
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
          <Select
            value={kind}
            onChange={(v) => setKind(v as (typeof KINDS)[number])}
            className="h-11 w-full rounded-control border border-line-input bg-surface px-2"
            locale={locale}
            label={tr("oc.res.docKind")}
            options={KINDS.map((k) => ({ value: k, label: tr(`doc.${k}`) }))}
          />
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
