import { myReviews, reviewableStays } from "@nivasgo/api-client";
import { formatDayMonth, t, type MessageKey } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { PublicShell } from "@/components/PublicShell";
import { WithdrawReviewButton } from "@/components/WithdrawReviewButton";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "review.mine"), robots: { index: false, follow: false } };
}

const STATUS: Record<string, MessageKey> = {
  pending: "review.status.pending",
  published: "review.status.published",
  rejected: "review.status.rejected",
  removed: "review.status.removed",
};

/** Stays you can review and the reviews you wrote, with their moderation status and reason. */
export default async function MyReviewsPage({
  searchParams,
}: {
  searchParams: Promise<{ sent?: string }>;
}) {
  const locale = await getLocale();
  const city = await getCity();
  const user = await currentUser(WEB_SESSION);
  const { sent } = await searchParams;
  if (!user) {
    return (
      <PublicShell locale={locale} city={city}>
        <div className="mx-auto flex max-w-[35rem] flex-col items-start gap-3 px-4 py-16">
          <h1 className="type-h1">{t(locale, "review.mine")}</h1>
          <Link
            href="/login?next=/reviews"
            className="flex h-11 items-center rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
          >
            {t(locale, "login")}
          </Link>
        </div>
      </PublicShell>
    );
  }
  const client = await sessionClient(WEB_SESSION);
  const [{ data: stays }, { data: mine }] = await Promise.all([
    reviewableStays({ client }),
    myReviews({ client }),
  ]);

  return (
    <PublicShell locale={locale} city={city} muted>
      <div className="mx-auto flex max-w-[45rem] flex-col gap-5 px-4 py-6">
        <h1 className="type-h1">{t(locale, "review.mine")}</h1>
        {sent && (
          <p role="status" className="rounded-card bg-available-bg p-4 text-available">
            {t(locale, "review.sent")}
          </p>
        )}
        {(stays ?? []).length > 0 && (
          <section aria-labelledby="to-review" className="flex flex-col gap-2">
            <h2 id="to-review" className="type-h3">
              {t(locale, "review.toWrite")}
            </h2>
            {(stays ?? []).map((s) => (
              <div
                key={s.stay_id}
                className="flex flex-wrap items-center justify-between gap-2 rounded-card border border-line bg-surface p-4"
              >
                <span>
                  <b>{s.property}</b>
                  <span className="block text-small text-ink-muted">
                    {formatDayMonth(locale, s.stayed_from)} –{" "}
                    {s.stayed_until
                      ? formatDayMonth(locale, s.stayed_until)
                      : t(locale, "review.now")}
                  </span>
                </span>
                <Link
                  href={`/reviews/new/${s.stay_id}`}
                  className="flex h-11 items-center rounded-chip bg-ink px-4 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
                >
                  {t(locale, "review.write")}
                </Link>
              </div>
            ))}
          </section>
        )}
        <section aria-labelledby="written" className="flex flex-col gap-2">
          <h2 id="written" className="type-h3">
            {t(locale, "review.written")}
          </h2>
          {(mine ?? []).length === 0 ? (
            <p className="text-ink-muted">
              {t(locale, (stays ?? []).length ? "review.noneWritten" : "review.noStays")}
            </p>
          ) : (
            (mine ?? []).map((r) => (
              <article
                key={r.id}
                className="flex flex-col gap-1 rounded-card border border-line bg-surface p-4"
              >
                <Link href={`/listing/${r.slug}`} className="font-semibold">
                  {r.property}
                </Link>
                <span className="text-small">
                  {t(locale, STATUS[r.status] ?? "review.status.pending")}
                  {r.moderation_reason ? ` · ${r.moderation_reason}` : ""}
                </span>
                <p className="text-ink-muted">{r.body}</p>
                {r.owner_reply && (
                  <p className="rounded-card bg-surface-subtle p-3 text-ink-muted">
                    <b>{t(locale, "review.ownerReply")}</b> {r.owner_reply}
                  </p>
                )}
                {r.status !== "removed" && <WithdrawReviewButton id={r.id} locale={locale} />}
              </article>
            ))
          )}
        </section>
      </div>
    </PublicShell>
  );
}
