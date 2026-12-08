import type { PublicReview, ReviewSummary } from "@nivasgo/api-client";
import { t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { photoSrcSet } from "@/lib/photo-sizes";

const ASPECTS = [
  ["safety", "review.safety"],
  ["cleanliness", "review.cleanliness"],
  ["food", "review.food"],
  ["owner_warden", "review.ownerWarden"],
  ["value", "review.value"],
] as const;

export const oneDecimal = (n: number) => n.toFixed(1);

/** "★ 4.4 · 38 reviews" (the rating is the Bayesian average; see ADR 0020). */
export function RatingLine({
  locale,
  rating,
  count,
}: {
  locale: Locale;
  rating: number;
  count: number;
}) {
  return (
    <span className="inline-flex items-center gap-1">
      <span aria-hidden className="text-accent">
        ★
      </span>
      <span>
        {t(locale, count === 1 ? "review.ratingLineOne" : "review.ratingLine", {
          rating: oneDecimal(rating),
          count,
        })}
      </span>
    </span>
  );
}

/** Aspect bars and the deposit number (docs/design/screens/web/Listing.dc.html, Reviews). */
export function ReviewSummaryBlock({ locale, s }: { locale: Locale; s: ReviewSummary }) {
  const rows: [MessageKey, string, number][] = ASPECTS.flatMap(([k, label]) =>
    s[k] == null ? [] : [[label as MessageKey, oneDecimal(s[k] as number), s[k] as number]],
  );
  return (
    <div className="flex flex-col gap-3">
      <p className="text-body font-semibold">
        <RatingLine locale={locale} rating={s.rating} count={s.count} />
      </p>
      <dl className="grid grid-cols-1 gap-x-8 gap-y-2 sm:grid-cols-2">
        {rows.map(([label, text, value]) => (
          <div key={label} className="flex items-center gap-3">
            <dt className="w-40 shrink-0 text-ink-muted">{t(locale, label)}</dt>
            <dd className="flex flex-1 items-center gap-2">
              <span className="h-1.5 flex-1 rounded-chip bg-line" aria-hidden>
                <span
                  className="block h-1.5 rounded-chip bg-accent"
                  style={{ width: `${(value / 5) * 100}%` }}
                />
              </span>
              <span className="w-8 text-right tabular-nums">{text}</span>
            </dd>
          </div>
        ))}
        {s.deposit_refund_percent != null && (
          <div className="flex items-center gap-3">
            <dt className="w-40 shrink-0 text-ink-muted">{t(locale, "review.depositOnTime")}</dt>
            <dd className="font-semibold">{s.deposit_refund_percent}%</dd>
          </div>
        )}
      </dl>
    </div>
  );
}

export function ReviewItem({ locale, r }: { locale: Locale; r: PublicReview }) {
  const [y, m] = r.month.split("-").map(Number);
  const month = new Intl.DateTimeFormat("en-IN", { month: "short", year: "numeric" }).format(
    new Date(y ?? 2026, (m ?? 1) - 1, 15),
  );
  return (
    <article className="flex flex-col gap-1.5 border-b border-line pb-4 last:border-b-0">
      <p className="text-small text-ink-muted">
        <b className="text-ink">{r.author_display}</b> ·{" "}
        {t(locale, r.still_living_there ? "review.livingFor" : "review.stayed", {
          months: r.stayed_months,
        })}{" "}
        · {month}{" "}
        <span className="whitespace-nowrap">
          · <span className="text-accent">★</span> {oneDecimal(r.overall)}
        </span>
      </p>
      <p className="leading-relaxed">{r.body}</p>
      {r.photo_sizes.length > 0 && (
        <ul className="flex gap-2">
          {r.photo_sizes.map((p) => (
            <li key={p.url}>
              {/* eslint-disable-next-line @next/next/no-img-element -- moderated photos on the CDN */}
              <img
                src={p.thumb_url ?? p.card_url ?? p.url}
                srcSet={photoSrcSet(p)}
                sizes="80px"
                loading="lazy"
                alt={t(locale, "review.photoAlt")}
                className="size-20 rounded-control object-cover"
              />
            </li>
          ))}
        </ul>
      )}
      {r.owner_reply && (
        <p className="rounded-card bg-surface-subtle p-3 text-ink-muted">
          <b>{t(locale, "review.ownerReply")}</b> {r.owner_reply}
        </p>
      )}
    </article>
  );
}

/** "Usually replies within 2 hours" from the median minutes. */
export function replyTimeText(locale: Locale, minutes: number): string {
  if (minutes < 60)
    return t(locale, "review.replyMinutes", { n: Math.max(5, Math.round(minutes / 5) * 5) });
  if (minutes < 24 * 60) return t(locale, "review.replyHours", { n: Math.round(minutes / 60) });
  return t(locale, "review.replyDays", { n: Math.round(minutes / 1440) });
}
