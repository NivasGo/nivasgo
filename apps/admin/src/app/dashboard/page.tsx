import { adminOverview } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { logoutAction } from "@/app/login/actions";
import { AdminShell } from "@/components/AdminShell";
import { ApiStatus } from "@/components/ApiStatus";
import { Stat } from "@/components/ui";
import { adminPage, canOpen } from "@/lib/admin";

/** Overview: every queue with its count, linking to the section that clears it. */
export default async function DashboardPage() {
  const { user, locale, client } = await adminPage("/dashboard");
  const { data: o } = await adminOverview({ client });
  const tiles: { label: Parameters<typeof t>[1]; value: number | undefined; href: string }[] = [
    { label: "admin.ov.documents", value: o?.documents_waiting, href: "/verification" },
    { label: "admin.ov.photos", value: o?.photos_waiting, href: "/photos" },
    { label: "admin.ov.reviews", value: o?.reviews_waiting, href: "/reviews" },
    { label: "admin.ov.flagged", value: o?.reviews_flagged, href: "/reviews?state=flagged" },
    {
      label: "admin.ov.suspended",
      value: o?.listings_suspended,
      href: "/listings?state=suspended",
    },
    { label: "admin.ov.disputes", value: o?.disputes_open, href: "/bookings?view=disputes" },
    { label: "admin.ov.erasure", value: o?.erasure_requests_open, href: "/users?view=requests" },
    {
      label: "admin.ov.erasureOverdue",
      value: o?.erasure_requests_overdue,
      href: "/users?view=requests",
    },
    { label: "admin.ov.stuck", value: o?.payments_stuck, href: "/finance" },
    { label: "admin.ov.refunds", value: o?.refunds_unsettled, href: "/finance" },
    { label: "admin.ov.integrations", value: o?.integration_failures_24h, href: "/integrations" },
    {
      label: "admin.ov.authorityWaiting",
      value: o?.authority_requests_waiting,
      href: "/authority-requests",
    },
  ];

  return (
    <AdminShell locale={locale} user={user} current="/dashboard" title={t(locale, "admin.title")}>
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <p className="text-small text-ink-muted" data-testid="logged-in-as">
            {t(locale, "login.loggedInAs", { name: user.name ?? user.phone })} ·{" "}
            {user.grants.map((g) => g.role).join(", ")}
            {user.mfa.qa_off ? "" : " · TOTP ✓"}
          </p>
          <p className="text-small text-ink-muted">{t(locale, "admin.idleNotice")}</p>
        </div>
        <form action={logoutAction}>
          <button type="submit" className="h-11 rounded-control border border-line-input px-3">
            {t(locale, "logout")}
          </button>
        </form>
      </div>
      <ApiStatus locale={locale} />
      {!o && <p role="alert">{t(locale, "search.error")}</p>}
      <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
        {tiles
          .filter((tile) => canOpen(user, tile.href.split("?")[0] ?? tile.href))
          .map((tile) => (
            <Stat
              key={tile.label}
              label={t(locale, tile.label)}
              value={tile.value ?? "—"}
              href={tile.href}
            />
          ))}
      </div>
    </AdminShell>
  );
}
