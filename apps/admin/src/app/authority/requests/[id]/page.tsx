import { getAuthorityRequest, requestResidents } from "@nivasgo/api-client";
import { formatDate, t } from "@nivasgo/i18n";
import { notFound } from "next/navigation";
import { AdminShell } from "@/components/AdminShell";
import { RequestStatus } from "@/components/AuthorityBits";
import { Card, btn, when } from "@/components/ui";
import { adminPage } from "@/lib/admin";

/**
 * One request. While it is approved and its window is open, the residents it covers (read-only; every
 * view is logged) and a watermarked PDF. Otherwise its status and, if refused or revoked, the reason.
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
  const residents = r.access_open
    ? (await requestResidents({ client, path: { request_id: id } })).data
    : undefined;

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

      {r.access_open && residents && (
        <>
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-[18px] font-bold">
              {t(locale, "authp.residents", { n: residents.residents.length })}
            </h2>
            <a
              href={`/authority/requests/${r.id}/pdf?language=${locale}`}
              className={`${btn.secondary} flex items-center no-underline`}
            >
              {t(locale, "authp.exportWatermarked")}
            </a>
          </div>
          <p className="rounded-control bg-warn-bg px-3 py-2 text-caption text-warn-text">
            {t(locale, "authp.readOnly")}
          </p>
          {residents.residents.length === 0 ? (
            <p className="text-ink-600">{t(locale, "authp.nobodyFound")}</p>
          ) : (
            <div className="overflow-x-auto rounded-card border border-line bg-ground">
              <table className="w-full min-w-[900px] border-collapse text-left">
                <thead className="bg-ground-muted text-caption text-ink-600">
                  <tr>
                    {(
                      [
                        "authp.colHostel",
                        "authp.colRoomBed",
                        "authp.colName",
                        "authp.colPhone",
                        "authp.colId",
                        "authp.colAddress",
                        "authp.colWork",
                        "authp.colEmergency",
                        "authp.colStay",
                      ] as const
                    ).map((k) => (
                      <th key={k} scope="col" className="p-3 font-semibold">
                        {t(locale, k)}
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
                      <td className="p-3">
                        {x.property}
                        <div className="text-caption text-ink-600">{x.locality}</div>
                      </td>
                      <td className="p-3">
                        {x.room} · {x.bed}
                      </td>
                      <td className="p-3">
                        <b>{x.full_name}</b>
                        <div className="text-caption text-ink-600">{x.gender}</div>
                      </td>
                      <td className="p-3">{x.phone}</td>
                      <td className="p-3">
                        {x.id_type} {x.id_masked}
                      </td>
                      <td className="p-3">{x.permanent_address}</td>
                      <td className="p-3">
                        {[x.occupation, x.employer_or_institute].filter(Boolean).join(" · ")}
                      </td>
                      <td className="p-3">
                        {x.emergency_contact_name} {x.emergency_contact_phone}
                      </td>
                      <td className="p-3">
                        {formatDate(new Date(x.move_in_date))} –{" "}
                        {x.move_out_date
                          ? formatDate(new Date(x.move_out_date))
                          : t(locale, "authp.now")}
                      </td>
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
