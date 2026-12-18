import { ownerBookingRequest, ownerRequests, type OwnerRequest } from "@nivasgo/api-client";
import { errorMessage, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { OwnerRequestCard } from "@/components/OwnerRequestCard";
import { RememberProperty } from "@/components/owner/RememberProperty";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PageHeader, EmptyState, btn } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "owner.requestsTitle"), robots: { index: false, follow: false } };
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

// Owner inbox: visits and booking requests to answer (docs/design/screens/ownerapp/Requests.dc.html).
// `?booking=<id>&reply=accept|decline`: where Accept and Decline in the owner's WhatsApp/email land
// (apps/api/app/notifications/quick_reply.py). That request is shown first with the Accept sheet or the decline
// reasons open; nothing is accepted or declined until the owner confirms. Logged out: login, then back here.
export default async function OwnerRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; cursor?: string; booking?: string; reply?: string }>;
}) {
  const locale = await getLocale();
  const { state: s, cursor, booking, reply: r } = await searchParams;
  const focusId = booking && UUID.test(booking) ? booking : undefined;
  const reply = r === "accept" || r === "decline" ? r : undefined;
  const ctx = await ownerContext(
    focusId
      ? `/owner/requests?booking=${focusId}${reply ? `&reply=${reply}` : ""}`
      : "/owner/requests",
  );
  // Staff never see requests (names, occupations): same as the other managers-only pages.
  if (!ctx.canManage) redirect("/owner/beds");
  const state = s === "all" ? "all" : "open";
  const client = await sessionClient(WEB_SESSION);
  const focus: { item?: OwnerRequest; code?: string } | undefined = focusId
    ? await ownerBookingRequest({ client, path: { booking_id: focusId } }).then((x) =>
        x.data
          ? { item: x.data }
          : { code: (x.error as { code?: string } | undefined)?.code ?? "generic" },
      )
    : undefined;
  // A request opened from a message belongs to its own property: switch the console to it (the header, the list),
  // and remember it like the switcher does. Only among this user's properties (the booking read already 404s others).
  const focusProperty = focus?.item
    ? ctx.properties.find((p) => p.id === focus.item?.property_id)
    : undefined;
  const switched =
    focusProperty && focusProperty.id !== ctx.property?.id ? focusProperty : undefined;
  const shell = switched ? { ...ctx, property: switched } : ctx;
  const { data, error } = await ownerRequests({
    client,
    query: { state, cursor, limit: 20, property_id: shell.property?.id },
  });
  const items = (data?.items ?? []).filter(
    (i) => !(focus?.item && i.kind === "booking" && i.id === focus.item.id),
  );

  return (
    <OwnerShell ctx={shell} locale={locale} active="requests">
      {switched && <RememberProperty id={switched.id} />}
      <PageHeader title={t(locale, "owner.requestsTitle")} sub={shell.property?.name} />
      <nav aria-label={t(locale, "owner.requestsTitle")} className="flex gap-2">
        {(["open", "all"] as const).map((x) => (
          <Link
            key={x}
            href={`/owner/requests?state=${x}`}
            aria-current={state === x ? "page" : undefined}
            className={`flex h-11 items-center rounded-chip px-4 no-underline ${
              state === x
                ? "bg-ink font-semibold text-surface hover:text-surface"
                : "bg-surface-subtle text-ink hover:bg-accent-tint"
            }`}
          >
            {t(locale, x === "open" ? "owner.requestsOpen" : "owner.requestsAll")}
          </Link>
        ))}
      </nav>
      {focus?.code && (
        <p role="alert" className="text-danger">
          {errorMessage(locale, focus.code)}
        </p>
      )}
      {focus?.item && (
        <div className="flex max-w-[60rem] flex-col gap-2">
          {reply && focus.item.status !== "requested" && (
            <p role="status" className="text-ink-muted">
              {t(locale, "owner.replyClosed")}
            </p>
          )}
          <OwnerRequestCard
            key={`focus-${focus.item.id}-${focus.item.status}`}
            item={focus.item}
            locale={locale}
            canMarkPaid={ctx.isOwner}
            holdHours={data?.hold_hours ?? 24}
            reply={focus.item.status === "requested" ? reply : undefined}
          />
        </div>
      )}
      {!data ? (
        <p role="alert" className="text-danger">
          {errorMessage(locale, (error as { code?: string } | undefined)?.code ?? "generic")}
        </p>
      ) : items.length === 0 && !focus?.item ? (
        <EmptyState
          text={t(locale, "owner.noRequests")}
          action={
            <Link href="/owner/listing" className={btn.secondary}>
              {t(locale, "oc.nav.listing")}
            </Link>
          }
        />
      ) : (
        <div className="flex max-w-[60rem] flex-col gap-3">
          {items.map((item) => (
            <OwnerRequestCard
              key={`${item.kind}-${item.id}-${item.status}`}
              item={item}
              locale={locale}
              canMarkPaid={ctx.isOwner}
              holdHours={data.hold_hours}
            />
          ))}
        </div>
      )}
      {data?.next_cursor && (
        <Link
          href={`/owner/requests?state=${state}&cursor=${encodeURIComponent(data.next_cursor)}`}
          className="flex h-11 items-center self-start rounded-chip bg-ink px-4 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
        >
          {t(locale, "search.next")} ›
        </Link>
      )}
    </OwnerShell>
  );
}
