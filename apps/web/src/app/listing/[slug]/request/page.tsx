import { getListing, myOpenRequests, problemCode, visitSlots } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { PublicShell } from "@/components/PublicShell";
import { RequestForm } from "@/components/RequestForm";
import { publicClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";

type P = {
  params: Promise<{ slug: string }>;
  searchParams: Promise<{ type?: string; reschedule?: string; room?: string; move_in?: string }>;
};

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "scheduleVisit"), robots: { index: false, follow: false } };
}

// Schedule visit / Request to book (docs/design/screens/tenant/Request.dc.html). Visitors choose
// "Log in" or "Continue as guest" (docs/adr/0022).
export default async function RequestPage({ params, searchParams }: P) {
  const { slug } = await params;
  const { type, reschedule, room, move_in } = await searchParams;
  const locale = await getLocale();
  const here = `/listing/${slug}/request${type ? `?type=${type === "book" ? "book" : "visit"}` : ""}`;
  const user = await currentUser(WEB_SESSION);
  if (!user && reschedule) redirect(`/login?next=${encodeURIComponent(here)}`);

  const client = publicClient(0);
  const [{ data: listing, error }, { data: slots }] = await Promise.all([
    getListing({ client, path: { slug } }),
    visitSlots({ client, path: { slug } }),
  ]);
  if (!listing) {
    if (problemCode(error) === "listing_not_found") notFound();
    throw new Error("listing unavailable");
  }
  const { data: open } = user
    ? await myOpenRequests({ client: await sessionClient(WEB_SESSION) })
    : { data: undefined };
  const place = locale === "te" && listing.locality_te ? listing.locality_te : listing.locality;

  return (
    <PublicShell locale={locale} city={listing.city_slug}>
      <div className="mx-auto flex max-w-[40rem] flex-col gap-5 px-4 py-6">
        <div>
          <Link href={`/listing/${slug}`} className="flex min-h-11 items-center text-small">
            ‹ {t(locale, "request.back")}
          </Link>
          <h1 className="type-h1">{listing.name}</h1>
          <p className="text-ink-muted">
            {place} · {t(locale, `gender.${listing.gender_policy}`)}
          </p>
        </div>
        {open && (
          <p className="text-small text-ink-muted">
            {t(locale, "request.openLimit", { limit: open.limit, open: open.open })}
          </p>
        )}
        <RequestForm
          locale={locale}
          propertyId={listing.id}
          initialTab={type === "book" ? "book" : "visit"}
          slots={slots?.slots ?? []}
          videoVisits={listing.video_visits}
          rooms={listing.fresh ? listing.rooms : []}
          initialRoomKey={room && /^\d-[01]-[01]-\d{1,9}$/.test(room) ? room : undefined}
          initialMoveIn={move_in && /^\d{4}-\d{2}-\d{2}$/.test(move_in) ? move_in : undefined}
          bookingAmountPaise={listing.booking_amount_paise}
          respondHours={slots?.respond_hours ?? 12}
          holdHours={slots?.hold_hours ?? 24}
          needsName={!user?.name}
          guest={user ? undefined : { loginHref: `/login?next=${encodeURIComponent(here)}` }}
          rescheduleVisitId={
            reschedule && /^[0-9a-f-]{36}$/.test(reschedule) ? reschedule : undefined
          }
        />
      </div>
    </PublicShell>
  );
}
