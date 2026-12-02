import { photoQueue } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { ADMIN_SESSION, hasRole, sessionClient } from "@nivasgo/web-session";
import Link from "next/link";
import { approvePhotoAction, logoutAction, rejectPhotoAction } from "@/app/login/actions";
import { AdminShell } from "@/components/AdminShell";
import { ApiStatus } from "@/components/ApiStatus";
import { IdleLogout } from "@/components/IdleLogout";
import { requireAdmin } from "@/lib/guard";
import { getLocale } from "@/lib/locale";

export default async function DashboardPage() {
  const user = await requireAdmin("ready");
  const locale = await getLocale();
  const canModerate = hasRole(user, "platform_admin", "moderator");
  const queue = canModerate
    ? ((await photoQueue({ client: await sessionClient(ADMIN_SESSION) })).data?.items ?? [])
    : [];

  return (
    <AdminShell locale={locale}>
      <IdleLogout />
      <div className="flex flex-wrap items-center justify-between gap-3">
        <div>
          <h1 className="text-[22px] font-bold">{t(locale, "admin.title")}</h1>
          <p className="text-caption text-ink-600" data-testid="logged-in-as">
            {t(locale, "login.loggedInAs", { name: user.name ?? user.phone })} ·{" "}
            {user.grants.map((g) => g.role).join(", ")} · TOTP ✓
          </p>
          <p className="text-caption text-ink-600">{t(locale, "admin.idleNotice")}</p>
        </div>
        <form action={logoutAction}>
          <button type="submit" className="h-9 rounded-control border border-line-input px-3">
            {t(locale, "logout")}
          </button>
        </form>
      </div>
      <ApiStatus locale={locale} />

      {canModerate && (
        <Link href="/reviews" className="flex min-h-11 items-center self-start font-semibold">
          {t(locale, "admin.reviews")} →
        </Link>
      )}
      {canModerate && (
        <section className="flex flex-col gap-3">
          <h2 className="text-[18px] font-bold">{t(locale, "admin.photoQueue")}</h2>
          {queue.length === 0 && <p className="text-ink-600">{t(locale, "admin.noPhotos")}</p>}
          <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {queue.map((photo) => (
              <article
                key={photo.id}
                className="overflow-hidden rounded-card border border-line bg-ground"
              >
                {photo.url && (
                  // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned preview
                  <img
                    src={photo.url}
                    alt={t(locale, `photo.label.${photo.label}`)}
                    className="aspect-[4/3] w-full object-cover"
                  />
                )}
                <div className="flex flex-col gap-2 p-3">
                  <span className="text-caption text-ink-600">
                    {t(locale, `photo.label.${photo.label}`)} · {photo.width}×{photo.height} WebP
                  </span>
                  <form action={approvePhotoAction.bind(null, photo.id)}>
                    <button
                      type="submit"
                      className="h-11 w-full rounded-control bg-teal-700 font-semibold text-ground"
                    >
                      {t(locale, "approve")}
                    </button>
                  </form>
                  <form action={rejectPhotoAction.bind(null, photo.id)} className="flex gap-2">
                    <input
                      name="reason"
                      required
                      minLength={5}
                      placeholder={t(locale, "reject.reason")}
                      aria-label={t(locale, "reject.reason")}
                      className="h-11 min-w-0 flex-1 rounded-control border border-line-input px-2 text-body"
                    />
                    <button
                      type="submit"
                      className="h-11 rounded-control border border-danger px-3 text-danger"
                    >
                      {t(locale, "reject")}
                    </button>
                  </form>
                </div>
              </article>
            ))}
          </div>
        </section>
      )}
    </AdminShell>
  );
}
