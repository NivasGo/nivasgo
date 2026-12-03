import { ownerRequests } from "@nivasgo/api-client";
import { errorMessage, t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { OwnerRequestCard } from "@/components/OwnerRequestCard";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { PageHeader, EmptyState, btn } from "@/components/owner/ui";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "owner.requestsTitle"), robots: { index: false, follow: false } };
}

// Owner inbox: visits and booking requests to answer (docs/design/screens/ownerapp/Requests.dc.html).
export default async function OwnerRequestsPage({
  searchParams,
}: {
  searchParams: Promise<{ state?: string; cursor?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/requests");
  const { state: s, cursor } = await searchParams;
  const state = s === "all" ? "all" : "open";
  const { data, error } = ctx.canManage
    ? await ownerRequests({
        client: await sessionClient(WEB_SESSION),
        query: { state, cursor, limit: 20, property_id: ctx.property?.id },
      })
    : { data: undefined, error: { code: "forbidden" } };

  return (
    <OwnerShell ctx={ctx} locale={locale} active="requests">
      <PageHeader title={t(locale, "owner.requestsTitle")} sub={ctx.property?.name} />
      <nav aria-label={t(locale, "owner.requestsTitle")} className="flex gap-2">
        {(["open", "all"] as const).map((x) => (
          <Link
            key={x}
            href={`/owner/requests?state=${x}`}
            aria-current={state === x ? "page" : undefined}
            className={`flex h-11 items-center rounded-chip border px-4 no-underline ${
              state === x
                ? "border-ink bg-surface-subtle font-semibold text-ink-hover"
                : "border-line-input bg-surface text-ink"
            }`}
          >
            {t(locale, x === "open" ? "owner.requestsOpen" : "owner.requestsAll")}
          </Link>
        ))}
      </nav>
      {!data ? (
        <p role="alert" className="text-danger">
          {errorMessage(locale, (error as { code?: string } | undefined)?.code ?? "generic")}
        </p>
      ) : data.items.length === 0 ? (
        <EmptyState
          text={t(locale, "owner.noRequests")}
          action={
            <Link href="/owner/listing" className={btn.secondary}>
              {t(locale, "oc.nav.listing")}
            </Link>
          }
        />
      ) : (
        <div className="flex max-w-[960px] flex-col gap-3">
          {data.items.map((item) => (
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
