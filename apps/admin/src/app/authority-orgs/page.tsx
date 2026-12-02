import {
  adminLocalities,
  listAuthorityOrgs,
  listCities,
  listRoleGrants,
} from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import Link from "next/link";
import {
  addOfficerAction,
  createAuthorityOrgAction,
  removeOfficerAction,
  setAuthorityLocalitiesAction,
} from "@/app/authority-actions";
import { AdminShell } from "@/components/AdminShell";
import { Card, Empty, ReasonForm, btn, input } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

const label = "flex flex-col gap-1 text-caption font-medium text-ink-600";
const check = "flex min-h-11 items-center gap-2 text-body text-ink-900";

/**
 * Authority organisations (docs/adr/0023): a police station, municipal body or other authority, the
 * localities it covers (its jurisdiction) and its officers (authority_user, TOTP at first login).
 */
export default async function AuthorityOrgsPage({
  searchParams,
}: {
  searchParams: Promise<{ city?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/authority-orgs");
  const sp = await searchParams;
  const { data: cities } = await listCities({ client });
  const city = cities?.find((c) => c.slug === sp.city)?.slug ?? cities?.[0]?.slug ?? "hyderabad";
  const [{ data: orgs }, { data: localities }, { data: grants }] = await Promise.all([
    listAuthorityOrgs({ client }),
    adminLocalities({ client, query: { city } }),
    listRoleGrants({ client }),
  ]);
  const officers = (grants ?? []).filter((g) => g.role === "authority_user");
  const name = (l: { name: string; name_te?: string | null }) =>
    locale === "te" && l.name_te ? l.name_te : l.name;

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/authority-orgs"
      title={t(locale, "admin.nav.authorityOrgs")}
      error={errorCode(sp.error)}
    >
      {!orgs && <p role="alert">{t(locale, "search.error")}</p>}
      {orgs && orgs.length === 0 && <Empty locale={locale} />}
      <ul className="flex flex-col gap-3">
        {(orgs ?? []).map((o) => (
          <li key={o.id}>
            <Card>
              <b>
                {o.name} · {t(locale, `authp.kind.${o.kind}`)} · {o.jurisdiction}
              </b>
              <p className="text-caption text-ink-600">
                {o.localities.map(name).join(", ")} ·{" "}
                {t(locale, "authp.officers", { n: o.officers })}
                {o.active ? "" : ` · ${t(locale, "authp.inactive")}`}
              </p>
              <ul className="flex flex-col gap-2">
                {officers
                  .filter((g) => g.authority_org_id === o.id)
                  .map((g) => (
                    <li key={g.id} className="flex flex-wrap items-center gap-2">
                      <span className="min-w-40">
                        {g.name ?? "—"} · ••{g.phone_last4}
                        {g.verification_note && (
                          <span className="block text-caption text-ink-600">
                            {t(locale, "authp.verifiedBy", { note: g.verification_note })}
                          </span>
                        )}
                      </span>
                      <ReasonForm
                        action={removeOfficerAction.bind(null, g.id)}
                        locale={locale}
                        label="admin.reasonOwner"
                        button="authp.removeOfficer"
                      />
                    </li>
                  ))}
              </ul>
              <form action={addOfficerAction.bind(null, o.id)} className="flex flex-col gap-2">
                <p className="text-caption text-ink-600">{t(locale, "authp.officerHelp")}</p>
                <div className="grid gap-2 md:grid-cols-[1fr_2fr_auto]">
                  <input
                    name="phone"
                    required
                    inputMode="tel"
                    maxLength={14}
                    placeholder={t(locale, "authp.officerPhone")}
                    aria-label={t(locale, "authp.officerPhone")}
                    className={input}
                  />
                  <input
                    name="verification_note"
                    required
                    minLength={5}
                    maxLength={300}
                    placeholder={t(locale, "authp.verificationNote")}
                    aria-label={t(locale, "authp.verificationNote")}
                    className={input}
                  />
                  <button type="submit" className={btn.secondary}>
                    {t(locale, "authp.addOfficer")}
                  </button>
                </div>
              </form>
              {o.city_slug === city && (
                <details>
                  <summary className="flex min-h-11 cursor-pointer items-center font-semibold">
                    {t(locale, "authp.editLocalities")}
                  </summary>
                  <form
                    action={setAuthorityLocalitiesAction.bind(null, o.id)}
                    className="flex flex-col gap-2"
                  >
                    <div className="grid grid-cols-2 gap-x-4 md:grid-cols-4">
                      {(localities ?? []).map((l) => (
                        <label key={l.id} className={check}>
                          <input
                            type="checkbox"
                            name="locality_ids"
                            value={l.id}
                            defaultChecked={o.localities.some((x) => x.id === l.id)}
                            className="size-5"
                          />
                          {name(l)}
                        </label>
                      ))}
                    </div>
                    <button type="submit" className={`${btn.primary} self-start`}>
                      {t(locale, "authp.saveLocalities")}
                    </button>
                  </form>
                </details>
              )}
            </Card>
          </li>
        ))}
      </ul>

      <h2 className="text-[18px] font-bold">{t(locale, "authp.newOrg")}</h2>
      <nav aria-label={t(locale, "authp.city")} className="flex flex-wrap gap-2">
        {(cities ?? []).map((c) => (
          <Link
            key={c.slug}
            href={`/authority-orgs?city=${c.slug}`}
            aria-current={c.slug === city ? "page" : undefined}
            className={`flex min-h-11 items-center rounded-chip border px-4 no-underline ${
              c.slug === city ? "border-teal-700 bg-teal-50 font-semibold" : "border-line-input"
            }`}
          >
            {locale === "te" && c.name_te ? c.name_te : c.name}
          </Link>
        ))}
      </nav>
      <Card>
        <form action={createAuthorityOrgAction.bind(null, city)} className="flex flex-col gap-3">
          <div className="grid gap-3 md:grid-cols-3">
            <label className={label}>
              {t(locale, "authp.orgName")}
              <input name="name" required minLength={3} maxLength={120} className={input} />
            </label>
            <label className={label}>
              {t(locale, "authp.orgKind")}
              <select name="kind" className={input} defaultValue="police">
                {(["police", "municipal", "other"] as const).map((k) => (
                  <option key={k} value={k}>
                    {t(locale, `authp.kind.${k}`)}
                  </option>
                ))}
              </select>
            </label>
            <label className={label}>
              {t(locale, "authp.jurisdictionName")}
              <input name="jurisdiction" required minLength={3} maxLength={120} className={input} />
            </label>
          </div>
          <fieldset>
            <legend className="text-caption font-medium text-ink-600">
              {t(locale, "authp.localities")} · {cities?.find((c) => c.slug === city)?.name ?? city}
            </legend>
            <div className="grid grid-cols-2 gap-x-4 md:grid-cols-4">
              {(localities ?? []).map((l) => (
                <label key={l.id} className={check}>
                  <input type="checkbox" name="locality_ids" value={l.id} className="size-5" />
                  {name(l)}
                </label>
              ))}
            </div>
          </fieldset>
          <button type="submit" className={`${btn.primary} self-start`}>
            {t(locale, "authp.createOrg")}
          </button>
        </form>
      </Card>
    </AdminShell>
  );
}
