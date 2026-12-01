import { reviewQueue } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { ADMIN_SESSION, hasRole, sessionClient } from "@nivasgo/web-session";
import Link from "next/link";
import { redirect } from "next/navigation";
import { decideReviewAction } from "@/app/reviews/actions";
import { AdminShell } from "@/components/AdminShell";
import { IdleLogout } from "@/components/IdleLogout";
import { requireAdmin } from "@/lib/guard";
import { getLocale } from "@/lib/locale";

const btn = "h-11 rounded-control px-3 font-semibold";

/** Review moderation: new reviews (oldest first) and published ones an owner flagged. */
export default async function ReviewQueuePage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string }>;
}) {
  const user = await requireAdmin("ready");
  if (!hasRole(user, "platform_admin", "moderator")) redirect("/dashboard");
  const locale = await getLocale();
  const state = (await searchParams).state === "flagged" ? "flagged" : "pending";
  const { data } = await reviewQueue({
    client: await sessionClient(ADMIN_SESSION),
    query: { state, limit: 50 },
  });
  const items = data?.items ?? [];

  return (
    <AdminShell locale={locale}>
      <IdleLogout />
      <Link href="/dashboard" className="flex min-h-11 items-center">
        ‹ {t(locale, "admin.title")}
      </Link>
      <h1 className="text-[22px] font-bold">{t(locale, "admin.reviews")}</h1>
      <nav aria-label={t(locale, "admin.reviews")} className="flex gap-2">
        {(["pending", "flagged"] as const).map((s) => (
          <Link
            key={s}
            href={`/reviews?state=${s}`}
            aria-current={state === s ? "page" : undefined}
            className={`flex min-h-11 items-center rounded-chip border px-4 no-underline ${
              state === s ? "border-teal-700 bg-teal-50 font-semibold" : "border-line-input"
            }`}
          >
            {t(locale, s === "pending" ? "admin.reviewsPending" : "admin.reviewsFlagged")}
          </Link>
        ))}
      </nav>
      {!data && <p role="alert">{t(locale, "search.error")}</p>}
      {data && items.length === 0 && <p className="text-ink-600">{t(locale, "admin.noReviews")}</p>}
      <ul className="flex flex-col gap-4">
        {items.map((r) => (
          <li
            key={r.id}
            className="flex flex-col gap-2 rounded-card border border-line bg-ground p-4"
          >
            <p className="text-caption text-ink-600">
              <b className="text-ink-900">{r.property}</b> · {r.author_display} ·{" "}
              {t(locale, "admin.reviewStars", { overall: r.overall.toFixed(1) })}
            </p>
            <p className="whitespace-pre-line">{r.body}</p>
            {r.photos.length > 0 && (
              <p className="text-caption">{t(locale, "admin.reviewPhotos")}</p>
            )}
            {r.flagged_reason && (
              <p className="rounded-card-sm bg-warn-bg p-3 text-warn-text">
                {t(locale, "admin.flaggedBecause", { reason: r.flagged_reason })}
              </p>
            )}
            <div className="flex flex-wrap items-end gap-2">
              <form
                action={decideReviewAction.bind(
                  null,
                  r.id,
                  state === "pending" ? "publish" : "keep",
                )}
              >
                <button type="submit" className={`${btn} bg-teal-700 text-ground`}>
                  {t(locale, state === "pending" ? "admin.publish" : "admin.keep")}
                </button>
              </form>
              <form
                action={decideReviewAction.bind(
                  null,
                  r.id,
                  state === "pending" ? "reject" : "remove",
                )}
                className="flex min-w-0 flex-1 gap-2"
              >
                <input
                  name="reason"
                  required
                  minLength={5}
                  placeholder={t(locale, "reject.reasonAuthor")}
                  aria-label={t(locale, "reject.reasonAuthor")}
                  className="h-11 min-w-0 flex-1 rounded-control border border-line-input px-2"
                />
                <button type="submit" className={`${btn} border border-danger text-danger`}>
                  {t(locale, state === "pending" ? "reject" : "admin.remove")}
                </button>
              </form>
            </div>
          </li>
        ))}
      </ul>
    </AdminShell>
  );
}
