import { getListing, listingReviews } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { PublicShell } from "@/components/PublicShell";
import { ReviewItem, ReviewSummaryBlock } from "@/components/Reviews";
import { publicClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";

type P = { params: Promise<{ slug: string }>; searchParams: Promise<{ cursor?: string }> };

export async function generateMetadata({ params }: P): Promise<Metadata> {
  const { slug } = await params;
  const locale = await getLocale();
  const { data } = await getListing({ client: publicClient(300), path: { slug } });
  return {
    title: data ? t(locale, "review.allTitle", { name: data.name }) : t(locale, "tab.reviews"),
    alternates: { canonical: `/listing/${slug}/reviews` },
  };
}

/** All published reviews of a listing, newest first (cursor pages). */
export default async function ListingReviewsPage({ params, searchParams }: P) {
  const { slug } = await params;
  const { cursor } = await searchParams;
  const locale = await getLocale();
  const client = publicClient(300);
  const [{ data: l }, { data: page }] = await Promise.all([
    getListing({ client, path: { slug } }),
    listingReviews({ client, path: { slug }, query: { cursor, limit: 20 } }),
  ]);
  if (!l || !page) notFound();

  return (
    <PublicShell locale={locale} city={l.city_slug}>
      <div className="mx-auto flex max-w-[820px] flex-col gap-5 px-4 py-6 sm:px-6">
        <Link href={`/listing/${l.slug}`} className="flex min-h-11 items-center">
          ‹ {t(locale, "request.back")}
        </Link>
        <h1 className="text-title font-bold">{t(locale, "review.allTitle", { name: l.name })}</h1>
        {l.reviews ? (
          <ReviewSummaryBlock locale={locale} s={l.reviews} />
        ) : (
          <p>{t(locale, "review.none")}</p>
        )}
        <div className="flex flex-col gap-4">
          {page.items.map((r) => (
            <ReviewItem key={r.id} locale={locale} r={r} />
          ))}
        </div>
        {page.next_cursor && (
          <Link
            href={`/listing/${l.slug}/reviews?cursor=${encodeURIComponent(page.next_cursor)}`}
            className="flex min-h-11 items-center self-start font-semibold"
          >
            {t(locale, "search.next")} ›
          </Link>
        )}
      </div>
    </PublicShell>
  );
}
