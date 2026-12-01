import { ownerRequests } from "@nivasgo/api-client";
import { errorMessage, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, hasRole, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { OwnerRequestCard } from "@/components/OwnerRequestCard";
import { getLocale } from "@/lib/locale";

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
  const user = await currentUser(WEB_SESSION);
  if (!user) redirect("/login?next=/owner/requests");
  const { state: s, cursor } = await searchParams;
  const state = s === "all" ? "all" : "open";
  const allowed = hasRole(user, "owner", "warden");
  const { data, error } = allowed
    ? await ownerRequests({
        client: await sessionClient(WEB_SESSION),
        query: { state, cursor, limit: 20 },
      })
    : { data: undefined, error: { code: "forbidden" } };

  return (
    <div className="min-h-dvh bg-ground-muted">
      <header className="border-b border-line bg-teal-900 text-ground">
        <div className="mx-auto flex h-14 max-w-[960px] items-center justify-between gap-3 px-4">
          <Link
            href="/owner"
            className="flex min-h-11 items-center text-ground no-underline hover:text-ground"
          >
            ‹ {t(locale, "owner.title")}
          </Link>
          <span className="rounded-control bg-ground px-1">
            <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
          </span>
        </div>
      </header>
      <main id="main" className="mx-auto flex max-w-[960px] flex-col gap-4 px-4 py-6">
        <h1 className="text-title font-bold">{t(locale, "owner.requestsTitle")}</h1>
        <nav aria-label={t(locale, "owner.requestsTitle")} className="flex gap-2">
          {(["open", "all"] as const).map((x) => (
            <Link
              key={x}
              href={`/owner/requests?state=${x}`}
              aria-current={state === x ? "page" : undefined}
              className={`flex h-11 items-center rounded-chip border px-4 no-underline ${
                state === x
                  ? "border-teal-700 bg-teal-50 font-semibold text-teal-800"
                  : "border-line-input bg-ground text-ink-900"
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
          <p className="text-ink-700">{t(locale, "owner.noRequests")}</p>
        ) : (
          <div className="flex flex-col gap-3">
            {data.items.map((item) => (
              <OwnerRequestCard
                key={`${item.kind}-${item.id}-${item.status}`}
                item={item}
                locale={locale}
                canMarkPaid={hasRole(user, "owner")}
                holdHours={data.hold_hours}
              />
            ))}
          </div>
        )}
        {data?.next_cursor && (
          <Link
            href={`/owner/requests?state=${state}&cursor=${encodeURIComponent(data.next_cursor)}`}
            className="flex h-11 items-center self-center rounded-control bg-teal-700 px-4 font-semibold text-ground no-underline hover:text-ground"
          >
            {t(locale, "search.next")} ›
          </Link>
        )}
      </main>
    </div>
  );
}
