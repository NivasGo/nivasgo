import {
  authorityOverview,
  authorityProperties,
  type AuthorityProperty,
  type DocumentState,
} from "@nivasgo/api-client";
import { formatDate, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { AdminShell } from "@/components/AdminShell";
import { Empty, Pager, Stat, Tabs, btn, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

/**
 * Authority portal home (docs/design/screens/admin/Authority.dc.html): the hostels in the officer's
 * jurisdiction with their compliance. No resident information; occupancy as totals only.
 */
export default async function AuthorityHome({
  searchParams,
}: {
  searchParams: Promise<{ gender?: string; cursor?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/authority");
  const sp = await searchParams;
  const gender = (["girls", "boys", "coed"] as const).find((g) => g === sp.gender);
  const [{ data: ov }, { data: page }] = await Promise.all([
    authorityOverview({ client }),
    authorityProperties({
      client,
      query: { gender_policy: gender, cursor: sp.cursor, limit: 50 },
    }),
  ]);
  const items = page?.items ?? [];

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/authority"
      title={t(locale, "authp.homeTitle")}
      error={errorCode(sp.error)}
    >
      {ov && (
        <p className="text-ink-muted">
          {ov.org.name} · {ov.org.jurisdiction} ·{" "}
          {ov.org.localities
            .map((l) => (locale === "te" && l.name_te ? l.name_te : l.name))
            .join(", ")}
        </p>
      )}
      {!ov && <p role="alert">{t(locale, "search.error")}</p>}
      {ov && (
        <div className="grid grid-cols-2 gap-3 md:grid-cols-4">
          <Stat label={t(locale, "authp.statHostels")} value={ov.hostels} />
          <Stat label={t(locale, "authp.statPoliceReg")} value={ov.police_registration_on_file} />
          <Stat label={t(locale, "authp.statCctv")} value={ov.cctv_problem} />
          <Stat label={t(locale, "authp.statFireNoc")} value={ov.fire_noc_expired} />
        </div>
      )}

      <div className="flex flex-wrap items-center justify-between gap-3">
        <h2 className="type-h3">{t(locale, "authp.complianceTitle")}</h2>
        <div className="flex flex-wrap gap-2">
          <a
            href={withQuery("/authority/export", { gender, language: locale })}
            className={`${btn.secondary} flex items-center no-underline`}
          >
            {t(locale, "authp.exportWatermarked")}
          </a>
          <Link
            href="/authority/requests"
            className={`${btn.primary} flex items-center no-underline hover:text-surface`}
          >
            {t(locale, "authp.requestDetails")}
          </Link>
        </div>
      </div>
      <Tabs
        locale={locale}
        label={t(locale, "authp.complianceTitle")}
        current={gender ?? "all"}
        tabs={[
          { key: "all", href: "/authority", text: "authp.filterAll" },
          { key: "girls", href: "/authority?gender=girls", text: "authp.filterGirls" },
          { key: "boys", href: "/authority?gender=boys", text: "authp.filterBoys" },
          { key: "coed", href: "/authority?gender=coed", text: "authp.filterCoed" },
        ]}
      />
      {page && items.length === 0 && <Empty locale={locale} />}
      {items.length > 0 && (
        <div className="overflow-x-auto rounded-card border border-line bg-surface">
          <table className="w-full min-w-[760px] border-collapse text-left">
            <thead className="bg-surface-subtle text-small text-ink-muted">
              <tr>
                {(
                  [
                    "authp.colHostel",
                    "authp.colType",
                    "authp.colPoliceReg",
                    "authp.colFireNoc",
                    "authp.colCctv",
                    "authp.colBadge",
                  ] as const
                ).map((k) => (
                  <th key={k} scope="col" className="p-3 font-semibold">
                    {t(locale, k)}
                  </th>
                ))}
              </tr>
            </thead>
            <tbody>
              {items.map((p) => (
                <Row key={p.id} p={p} locale={locale} />
              ))}
            </tbody>
          </table>
        </div>
      )}
      <p className="text-small text-ink-muted">{t(locale, "authp.noResidentData")}</p>
      <Pager
        locale={locale}
        href={
          page?.next_cursor ? withQuery("/authority", { gender, cursor: page.next_cursor }) : null
        }
      />
    </AdminShell>
  );
}

function docText(locale: Locale, d: DocumentState): { text: string; ok: boolean } {
  const label = t(locale, `authp.doc.${d.status}` as MessageKey);
  const until = d.expires_on
    ? ` · ${new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" }).format(new Date(d.expires_on))}`
    : "";
  return { text: label + until, ok: d.status === "valid" || d.status === "expiring" };
}

function Row({ p, locale }: { p: AuthorityProperty; locale: Locale }) {
  const police = docText(locale, p.police_registration);
  const fire = docText(locale, p.fire_noc);
  const cctvOk = !p.cctv.overdue && p.cctv.cameras_working === p.cctv.cameras_total;
  const cctv = p.cctv.checked_at
    ? `${p.cctv.cameras_working}/${p.cctv.cameras_total} · ${formatDate(new Date(p.cctv.checked_at))}`
    : t(locale, "authp.cctvNever");
  const tone = (ok: boolean) => (ok ? "text-available" : "text-danger");
  return (
    <tr className="border-t border-line align-top">
      <td className="p-3">
        <b>{p.name}</b>
        <div className="text-small text-ink-muted">
          {p.locality} · {p.address}
        </div>
        <div className="text-small text-ink-muted">
          {p.operator} · {p.operator_phone}
        </div>
      </td>
      <td className="p-3">
        {t(locale, `authp.gender.${p.gender_policy}` as MessageKey)} ·{" "}
        {t(locale, "authp.bedsOccupied", { occupied: p.beds_occupied, total: p.beds_total })}
      </td>
      <td className={`p-3 ${tone(police.ok)}`}>{police.text}</td>
      <td className={`p-3 ${tone(fire.ok)}`}>{fire.text}</td>
      <td className={`p-3 ${tone(cctvOk)}`}>
        {cctv}
        {p.cctv.overdue && p.cctv.checked_at && (
          <div className="text-small">{t(locale, "authp.cctvOverdue")}</div>
        )}
      </td>
      <td className="p-3">
        <span
          className={`rounded-chip px-2 py-0.5 text-small ${
            p.badge === "active"
              ? "bg-surface-subtle text-ink-hover"
              : p.badge === "pending"
                ? "bg-warn-bg text-warn-text"
                : "bg-surface-subtle text-ink-muted"
          }`}
        >
          {t(locale, `authp.badge.${p.badge}` as MessageKey)}
        </span>
      </td>
    </tr>
  );
}
