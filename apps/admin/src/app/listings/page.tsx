import { adminListings } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { reinstateListingAction, suspendListingAction } from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import { Card, Empty, Pager, ReasonForm, Tabs, btn, input, withQuery } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

type State = "listed" | "unlisted" | "suspended";

/** Listings: find a PG, suspend it with a reason (owner told, cannot relist), or reinstate it. */
export default async function ListingsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; q?: string; cursor?: string; error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/listings");
  const sp = await searchParams;
  const state: State = sp.state === "unlisted" || sp.state === "suspended" ? sp.state : "listed";
  const q = (sp.q ?? "").slice(0, 60);
  const { data } = await adminListings({
    client,
    query: { state, q: q || undefined, cursor: sp.cursor, limit: 20 },
  });
  const items = data?.items ?? [];
  const here = withQuery("/listings", { state, q });
  // The public web app's origin (the same WEB_BASE_URL the API uses), read at request time.
  const site = process.env.WEB_BASE_URL ?? "http://localhost:3100";

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/listings"
      title={t(locale, "admin.nav.listings")}
      error={errorCode(sp.error)}
    >
      <Tabs
        locale={locale}
        label={t(locale, "admin.nav.listings")}
        current={state}
        tabs={(["listed", "unlisted", "suspended"] as const).map((s) => ({
          key: s,
          href: withQuery("/listings", { state: s, q }),
          text: `admin.lst.${s}`,
        }))}
      />
      <form className="flex flex-wrap gap-2" action="/listings">
        <input type="hidden" name="state" value={state} />
        <input
          name="q"
          defaultValue={q}
          maxLength={60}
          placeholder={t(locale, "admin.lst.search")}
          aria-label={t(locale, "admin.lst.search")}
          className={`${input} flex-1`}
        />
        <button type="submit" className={btn.secondary}>
          {t(locale, "admin.find")}
        </button>
      </form>
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      {data && items.length === 0 && <Empty locale={locale} />}
      <ul className="flex flex-col gap-3">
        {items.map((p) => (
          <li key={p.id}>
            <Card>
              <p className="font-semibold">
                {p.name}
                <span className="font-normal text-ink-600">
                  {" "}
                  · {[p.locality, p.city].filter(Boolean).join(", ")} · {p.operator}
                </span>
              </p>
              <p className="text-caption text-ink-600">
                {t(locale, "admin.lst.photos", {
                  approved: p.approved_photos,
                  pending: p.pending_photos,
                })}
                {p.badge ? ` · ${t(locale, "admin.lst.badge")}` : ""}
              </p>
              {p.suspension_reason && (
                <p className="rounded-card-sm bg-warn-bg p-3 text-warn-text">
                  {t(locale, "admin.lst.suspendedBecause", { reason: p.suspension_reason })}
                </p>
              )}
              <div className="flex flex-wrap items-start gap-2">
                {p.listed && (
                  <a
                    href={`${site}/listing/${p.slug}`}
                    target="_blank"
                    rel="noreferrer"
                    className="flex min-h-11 items-center font-semibold"
                  >
                    {t(locale, "admin.lst.view")} ↗
                  </a>
                )}
                {p.suspended_at ? (
                  <form action={reinstateListingAction.bind(null, p.id, here)}>
                    <button type="submit" className={btn.primary}>
                      {t(locale, "admin.lst.reinstate")}
                    </button>
                  </form>
                ) : (
                  <ReasonForm
                    action={suspendListingAction.bind(null, p.id, here)}
                    locale={locale}
                    label="admin.reasonOwner"
                    button="admin.lst.suspend"
                  />
                )}
              </div>
            </Card>
          </li>
        ))}
      </ul>
      <Pager
        locale={locale}
        href={
          data?.next_cursor ? withQuery("/listings", { state, q, cursor: data.next_cursor }) : null
        }
      />
    </AdminShell>
  );
}
