import {
  authorityProperties,
  getAuthorityRequest,
  listAuthorityRequests,
} from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import Link from "next/link";
import { createAuthorityRequestAction } from "@/app/authority-actions";
import { AdminShell } from "@/components/AdminShell";
import { RequestStatus } from "@/components/AuthorityBits";
import { Card, Empty, Pager, btn, input, when, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

const label = "flex flex-col gap-1 text-caption font-medium text-ink-600";
const radio = "flex min-h-11 items-center gap-2 text-body text-ink-900";

/**
 * "Request resident details" (docs/design/screens/admin/Authority.dc.html): a legal reference, a purpose,
 * one hostel register or one named person, 24 or 72 hours. Two NivasGo officers approve; access is
 * read-only and ends automatically. `?follows=<id>` starts a request that narrows an earlier one (several
 * people matched a name): the earlier details are filled in, the officer adds the mobile or the hostel.
 * Below: the organisation's requests.
 */
export default async function AuthorityRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ cursor?: string; error?: string; follows?: string }>;
}) {
  const { user, locale, client } = await adminPage("/authority/requests");
  const sp = await searchParams;
  const followsId = sp.follows && /^[0-9a-f-]{36}$/i.test(sp.follows) ? sp.follows : undefined;
  const [{ data: hostels }, { data: page }, earlier] = await Promise.all([
    authorityProperties({ client, query: { limit: 100 } }),
    listAuthorityRequests({ client, query: { cursor: sp.cursor, limit: 20 } }),
    followsId ? getAuthorityRequest({ client, path: { request_id: followsId } }) : undefined,
  ]);
  const items = page?.items ?? [];
  const prev = earlier?.data;

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/authority/requests"
      title={t(locale, "authp.requestDetails")}
      error={errorCode(sp.error)}
    >
      <Card>
        <p className="text-caption text-ink-600">{t(locale, "authp.requestHelp")}</p>
        {prev && (
          <p role="status" className="rounded-card-sm bg-warn-bg p-3 text-warn-text">
            {t(locale, "authp.narrowing", { reference: prev.reference })}
          </p>
        )}
        <form action={createAuthorityRequestAction} className="flex flex-col gap-3">
          {prev && <input type="hidden" name="follows_request_id" value={prev.id} />}
          <label className={label}>
            {t(locale, "authp.legalReference")}
            <input
              name="legal_reference"
              required
              minLength={5}
              maxLength={300}
              className={input}
              defaultValue={prev?.legal_reference}
              placeholder="FIR 214/2026, PS Gachibowli, s.94 BNSS"
            />
          </label>
          <label className={label}>
            {t(locale, "authp.purpose")}
            <select
              name="purpose"
              required
              className={input}
              defaultValue={prev?.purpose ?? "investigation"}
            >
              {(["missing_person", "investigation", "safety_inspection"] as const).map((p) => (
                <option key={p} value={p}>
                  {t(locale, `authp.purpose.${p}`)}
                </option>
              ))}
            </select>
            <span className="font-normal">{t(locale, "authp.purposeFields")}</span>
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-caption font-medium text-ink-600">
              {t(locale, "authp.scope")}
            </legend>
            <label className={radio}>
              <input type="radio" name="scope" value="person" defaultChecked className="size-5" />
              {t(locale, "authp.scope.person")}
            </label>
            <label className={radio}>
              <input
                type="radio"
                name="scope"
                value="register"
                defaultChecked={prev?.scope === "register"}
                disabled={!!prev}
                className="size-5"
              />
              {t(locale, "authp.scope.register")}
            </label>
          </fieldset>
          <div className="grid gap-3 md:grid-cols-2">
            <label className={label}>
              {t(locale, "authp.personName")}
              <input
                name="person_name"
                maxLength={120}
                defaultValue={prev?.person_name ?? undefined}
                className={input}
              />
            </label>
            <label className={label}>
              {t(locale, "authp.personPhone")}
              <input
                name="person_phone"
                inputMode="tel"
                maxLength={14}
                defaultValue={prev?.person_phone?.slice(3) ?? undefined}
                className={input}
              />
            </label>
          </div>
          <label className={label}>
            {t(locale, "authp.hostel")}
            <select name="property_id" className={input} defaultValue={prev?.property_id ?? ""}>
              <option value="">{t(locale, "authp.hostelAny")}</option>
              {(hostels?.items ?? []).map((h) => (
                <option key={h.id} value={h.id}>
                  {h.name} · {h.locality}
                </option>
              ))}
            </select>
          </label>
          <fieldset className="flex flex-col gap-1">
            <legend className="text-caption font-medium text-ink-600">
              {t(locale, "authp.accessFor")}
            </legend>
            <div className="flex flex-wrap gap-4">
              {(["72", "24"] as const).map((h) => (
                <label key={h} className={radio}>
                  <input
                    type="radio"
                    name="access_hours"
                    value={h}
                    defaultChecked={h === "72"}
                    className="size-5"
                  />
                  {t(locale, "authp.hours", { hours: h })}
                </label>
              ))}
            </div>
          </fieldset>
          <label className={radio}>
            <input type="checkbox" name="confidential" className="size-5" />
            {t(locale, "authp.confidential")}
          </label>
          <label className={label}>
            {t(locale, "authp.confidentialReason")}
            <input name="confidential_reason" maxLength={300} className={input} />
          </label>
          <button type="submit" className={`${btn.primary} self-start`}>
            {t(locale, "authp.submit")}
          </button>
        </form>
      </Card>

      <h2 className="text-[18px] font-bold">{t(locale, "authp.yourRequests")}</h2>
      {!page && <p role="alert">{t(locale, "search.error")}</p>}
      {page && items.length === 0 && <Empty locale={locale} />}
      <ul className="flex flex-col gap-2">
        {items.map((r) => (
          <li key={r.id}>
            <Link
              href={`/authority/requests/${r.id}`}
              className="flex min-h-11 flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-ground p-3 text-ink-900 no-underline hover:border-teal-700"
            >
              <span>
                <b>{r.reference}</b> · {t(locale, `authp.scope.${r.scope}`)}
                {r.locality ? ` · ${r.locality}` : ""} ·{" "}
                <span className="text-ink-600">{when(r.requested_at)}</span>
              </span>
              <RequestStatus locale={locale} r={r} />
            </Link>
          </li>
        ))}
      </ul>
      <Pager
        locale={locale}
        href={
          page?.next_cursor ? withQuery("/authority/requests", { cursor: page.next_cursor }) : null
        }
      />
    </AdminShell>
  );
}
