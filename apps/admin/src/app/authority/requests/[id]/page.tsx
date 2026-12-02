import {
  getAuthorityRequest,
  problemCode,
  requestResidents,
  type AuthorityResidentRow,
  type RequestResidents,
} from "@nivasgo/api-client";
import { formatDate, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { notFound } from "next/navigation";
import type { ReactNode } from "react";
import { AdminShell } from "@/components/AdminShell";
import { RequestStatus } from "@/components/AuthorityBits";
import { Card, btn, when } from "@/components/ui";
import { adminPage } from "@/lib/admin";

type Field = RequestResidents["fields"][number];
type Column = {
  head: MessageKey;
  needs: Field[];
  cell: (x: AuthorityResidentRow, locale: Locale) => ReactNode;
};

const POLICE = ["not_started", "submitted", "verified", "rejected"] as const;

/** A column shows only when the request's purpose allows every field it needs (docs/adr/0023). */
const COLUMNS: Column[] = [
  {
    head: "authp.colHostel",
    needs: [],
    cell: (x) => (
      <>
        {x.property}
        <div className="text-caption text-ink-600">{x.locality}</div>
      </>
    ),
  },
  { head: "authp.colRoomBed", needs: ["room", "bed"], cell: (x) => `${x.room} · ${x.bed}` },
  {
    head: "authp.colName",
    needs: ["full_name", "gender"],
    cell: (x) => (
      <>
        <b>{x.full_name}</b>
        <div className="text-caption text-ink-600">{x.gender}</div>
      </>
    ),
  },
  { head: "authp.colPhone", needs: ["phone"], cell: (x) => x.phone },
  {
    head: "authp.colId",
    needs: ["id_type", "id_masked"],
    cell: (x) => `${x.id_type} ${x.id_masked}`,
  },
  { head: "authp.colAddress", needs: ["permanent_address"], cell: (x) => x.permanent_address },
  {
    head: "authp.colWork",
    needs: ["occupation", "employer_or_institute"],
    cell: (x) => [x.occupation, x.employer_or_institute].filter(Boolean).join(" · "),
  },
  {
    head: "authp.colEmergency",
    needs: ["emergency_contact_name", "emergency_contact_phone"],
    cell: (x) => `${x.emergency_contact_name} ${x.emergency_contact_phone}`,
  },
  {
    head: "authp.colStay",
    needs: ["move_in_date"],
    cell: (x, locale) =>
      `${formatDate(new Date(x.move_in_date))} – ${
        x.move_out_date ? formatDate(new Date(x.move_out_date)) : t(locale, "authp.now")
      }`,
  },
  {
    head: "authp.colPolice",
    needs: ["police_verification"],
    cell: (x, locale) => {
      const pv = POLICE.find((v) => v === x.police_verification);
      return pv ? t(locale, `police.${pv}`) : x.police_verification;
    },
  },
];

/**
 * One request. While it is approved and its window is open, the residents it covers (read-only; every
 * view is logged), with only the fields its purpose allows, and a watermarked PDF. A request about one
 * named person shows rows only when exactly one person matches; with more, only the counts and a link to
 * make a narrower request. Otherwise its status and, if refused or revoked, the reason.
 */
export default async function AuthorityRequestPage({
  params,
}: {
  params: Promise<{ id: string }>;
}) {
  const { user, locale, client } = await adminPage("/authority/requests");
  const { id } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const { data: r } = await getAuthorityRequest({ client, path: { request_id: id } });
  if (!r) notFound();
  const read = r.access_open
    ? await requestResidents({ client, path: { request_id: id } })
    : undefined;
  const residents = read?.data;
  const tooMany =
    read?.error && problemCode(read.error) === "too_many_matches"
      ? ((read.error as { counts?: { matches?: number; hostels?: number } }).counts ?? {})
      : undefined;
  const columns = residents
    ? COLUMNS.filter((c) => c.needs.every((f) => residents.fields.includes(f)))
    : [];

  return (
    <AdminShell locale={locale} user={user} current="/authority/requests" title={r.reference}>
      <Card>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <b>
            {t(locale, `authp.scope.${r.scope}`)} · {t(locale, `authp.purpose.${r.purpose}`)}
          </b>
          <RequestStatus locale={locale} r={r} />
        </div>
        <dl className="grid grid-cols-[auto_1fr] gap-x-4 gap-y-1">
          <dt className="text-ink-600">{t(locale, "authp.legalReference")}</dt>
          <dd>{r.legal_reference}</dd>
          {r.follows_request_id && r.follows_reference && (
            <>
              <dt className="text-ink-600">{t(locale, "authp.follows")}</dt>
              <dd>
                <Link href={`/authority/requests/${r.follows_request_id}`}>
                  {r.follows_reference}
                </Link>
              </dd>
            </>
          )}
          {r.person_name && (
            <>
              <dt className="text-ink-600">{t(locale, "authp.personName")}</dt>
              <dd>
                {r.person_name}
                {r.person_phone ? ` · ${r.person_phone}` : ""}
              </dd>
            </>
          )}
          {r.property && (
            <>
              <dt className="text-ink-600">{t(locale, "authp.hostel")}</dt>
              <dd>
                {r.property} · {r.locality}
              </dd>
            </>
          )}
          <dt className="text-ink-600">{t(locale, "authp.accessFor")}</dt>
          <dd>{t(locale, "authp.hours", { hours: r.access_hours })}</dd>
          <dt className="text-ink-600">{t(locale, "authp.requestedAt")}</dt>
          <dd>{when(r.requested_at)}</dd>
          {r.confidential && (
            <>
              <dt className="text-ink-600">{t(locale, "authp.confidentialShort")}</dt>
              <dd>{t(locale, "authp.ownerNotTold")}</dd>
            </>
          )}
        </dl>
        {r.close_reason && (
          <p className="rounded-card-sm bg-warn-bg p-3 text-warn-text">
            {t(locale, "authp.closedBecause", { reason: r.close_reason })}
          </p>
        )}
      </Card>

      {tooMany && (
        <Card>
          <p role="status" className="rounded-card-sm bg-warn-bg p-3 text-warn-text">
            {t(locale, "authp.tooManyMatches", {
              matches: tooMany.matches ?? 0,
              hostels: tooMany.hostels ?? 0,
            })}
          </p>
          <Link
            href={`/authority/requests?follows=${r.id}`}
            className={`${btn.primary} flex items-center self-start no-underline`}
          >
            {t(locale, "authp.narrow")}
          </Link>
        </Card>
      )}

      {r.access_open && residents && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[18px] font-bold">
              {t(locale, "authp.residents", { n: residents.residents.length })}
            </h2>
            {residents.residents.length > 0 && (
              <a
                href={`/authority/requests/${r.id}/pdf?language=${locale}`}
                className={`${btn.secondary} flex items-center no-underline`}
              >
                {t(locale, "authp.exportWatermarked")}
              </a>
            )}
          </div>
          <p className="rounded-control bg-warn-bg px-3 py-2 text-caption text-warn-text">
            {t(locale, "authp.readOnly")}
          </p>
          {r.purpose === "safety_inspection" && (
            <p className="text-caption text-ink-600">{t(locale, "authp.limitedFields")}</p>
          )}
          {residents.residents.length === 0 ? (
            <p role="status" className="text-ink-600">
              {t(locale, "authp.nobodyFound")}
            </p>
          ) : (
            <div className="overflow-x-auto rounded-card border border-line bg-ground">
              <table
                className={`w-full border-collapse text-left ${
                  columns.length > 6 ? "min-w-[900px]" : "min-w-[560px]"
                }`}
              >
                <thead className="bg-ground-muted text-caption text-ink-600">
                  <tr>
                    {columns.map((c) => (
                      <th key={c.head} scope="col" className="p-3 font-semibold">
                        {t(locale, c.head)}
                      </th>
                    ))}
                  </tr>
                </thead>
                <tbody>
                  {residents.residents.map((x) => (
                    <tr
                      key={`${x.property}-${x.room}-${x.bed}-${x.move_in_date}`}
                      className="border-t border-line align-top"
                    >
                      {columns.map((c) => (
                        <td key={c.head} className="p-3">
                          {c.cell(x, locale)}
                        </td>
                      ))}
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </AdminShell>
  );
}
