import { myComplaints } from "@nivasgo/api-client";
import { formatDayMonth, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { ComplaintForm } from "@/components/ComplaintForm";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "cp.mine"), robots: { index: false, follow: false } };
}

/**
 * Complaints for residents (docs/adr/0032 §4): raise one about the place you live now (your verified mobile is
 * the resident's phone on a current stay) and follow each one's status.
 */
export default async function MyComplaintsPage() {
  const locale = await getLocale();
  const city = await getCity();
  const user = await currentUser(WEB_SESSION);
  if (!user) {
    return (
      <PublicShell locale={locale} city={city}>
        <div className="mx-auto flex max-w-[35rem] flex-col items-start gap-3 px-4 py-16">
          <h1 className="type-h1">{t(locale, "cp.mine")}</h1>
          <Link
            href="/login?next=/complaints"
            className="flex h-11 items-center rounded-chip bg-ink px-5 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
          >
            {t(locale, "login")}
          </Link>
        </div>
      </PublicShell>
    );
  }
  const { data } = await myComplaints({ client: await sessionClient(WEB_SESSION) });

  return (
    <PublicShell locale={locale} city={city} tab="account" muted>
      <div className="mx-auto flex max-w-[45rem] flex-col gap-5 px-4 py-6">
        <h1 className="type-h1">{t(locale, "cp.mine")}</h1>
        {!data ? (
          <p role="alert" className="text-danger">
            {t(locale, "search.error")}
          </p>
        ) : (
          <>
            {data.items.length > 0 && (
              <ul className="flex flex-col gap-2">
                {data.items.map((c) => (
                  <li key={c.id}>
                    <Link
                      href={`/complaints/${c.id}`}
                      className="flex min-h-11 flex-col gap-1 rounded-card border border-line bg-surface p-4 text-ink no-underline"
                    >
                      <span className="flex flex-wrap items-center justify-between gap-2">
                        <span className="font-semibold">{t(locale, `cp.cat.${c.category}`)}</span>
                        <span className="rounded-chip bg-surface-subtle px-3 py-1 text-small font-medium">
                          {t(locale, `cp.status.${c.status}`)}
                        </span>
                      </span>
                      <span className="line-clamp-2 break-words text-ink-muted">
                        {c.description}
                      </span>
                      <span className="text-small text-ink-muted tabular-nums">
                        {c.ref} ·{" "}
                        {t(locale, "cp.raised", { date: formatDayMonth(locale, c.created_at) })}
                      </span>
                    </Link>
                  </li>
                ))}
              </ul>
            )}
            <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
              <h2 className="type-h3">{t(locale, "cp.new")}</h2>
              {data.can_raise && data.property_name ? (
                <>
                  <p className="text-ink-muted">
                    {t(locale, "cp.mineSub", { property: data.property_name })}
                  </p>
                  <ComplaintForm locale={locale} />
                </>
              ) : (
                <p className="text-ink-muted">{t(locale, "cp.noStay")}</p>
              )}
            </section>
          </>
        )}
      </div>
    </PublicShell>
  );
}
