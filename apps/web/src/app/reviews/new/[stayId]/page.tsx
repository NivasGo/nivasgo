import { reviewableStays } from "@nivasgo/api-client";
import { formatDayMonth, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { notFound, redirect } from "next/navigation";
import { PublicShell } from "@/components/PublicShell";
import { ReviewForm } from "@/components/ReviewForm";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "review.title"), robots: { index: false, follow: false } };
}

export default async function WriteReviewPage({ params }: { params: Promise<{ stayId: string }> }) {
  const { stayId } = await params;
  if (!/^[0-9a-f-]{36}$/i.test(stayId)) notFound();
  if (!(await currentUser(WEB_SESSION)))
    redirect(`/login?next=${encodeURIComponent(`/reviews/new/${stayId}`)}`);
  const locale = await getLocale();
  const { data } = await reviewableStays({ client: await sessionClient(WEB_SESSION) });
  const s = (data ?? []).find((x) => x.stay_id === stayId);
  if (!s) redirect("/reviews");

  return (
    <PublicShell locale={locale} city={await getCity()}>
      <div className="mx-auto flex max-w-[560px] flex-col gap-4 px-4 py-6">
        <h1 className="text-title font-bold">{t(locale, "review.title")}</h1>
        <p className="text-ink-700">
          <b>{s.property}</b> ·{" "}
          {t(locale, "review.youStayed", {
            from: formatDayMonth(s.stayed_from),
            to: s.stayed_until ? formatDayMonth(s.stayed_until) : t(locale, "review.now"),
          })}
        </p>
        <ReviewForm
          locale={locale}
          stayId={s.stay_id}
          propertyId={s.property_id}
          foodIncluded={s.food_included}
          movedOut={!!s.stayed_until}
          display={s.author_display}
        />
      </div>
    </PublicShell>
  );
}
