import { myComplaint } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound, redirect } from "next/navigation";
import { reopenComplaintAction } from "@/app/complaints/actions";
import { ComplaintTimeline } from "@/components/ComplaintTimeline";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "cp.mine"), robots: { index: false, follow: false } };
}

/** One of your complaints: what you wrote, its status, what happened, and Reopen within 7 days. */
export default async function MyComplaintPage({
  params,
  searchParams,
}: {
  params: Promise<{ id: string }>;
  searchParams: Promise<{ sent?: string; reopened?: string; error?: string }>;
}) {
  const { id } = await params;
  const sp = await searchParams;
  if (!/^[0-9a-f-]{36}$/i.test(id)) notFound();
  const locale = await getLocale();
  const city = await getCity();
  if (!(await currentUser(WEB_SESSION))) redirect(`/login?next=/complaints/${id}`);
  const { data: c } = await myComplaint({
    client: await sessionClient(WEB_SESSION),
    path: { complaint_id: id },
  });
  if (!c) notFound();
  const error = sp.error && /^[a-z_]{2,40}$/.test(sp.error) ? sp.error : null;

  return (
    <PublicShell locale={locale} city={city} tab="account" muted>
      <div className="mx-auto flex max-w-[45rem] flex-col gap-5 px-4 py-6">
        <Link href="/complaints" className="flex min-h-11 items-center self-start">
          ← {t(locale, "cp.mine")}
        </Link>
        {sp.sent && (
          <p role="status" className="rounded-card bg-available-bg p-4 text-available">
            {t(locale, "cp.sent", { ref: c.ref })}
          </p>
        )}
        {sp.reopened && (
          <p role="status" className="rounded-card bg-available-bg p-4 text-available">
            {t(locale, "cp.reopened")}
          </p>
        )}
        {error && (
          <p role="alert" className="rounded-card bg-warn-bg p-4 text-warn-text">
            {errorMessage(locale, error)}
          </p>
        )}
        <section className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h1 className="type-h2">{t(locale, `cp.cat.${c.category}`)}</h1>
            <span className="rounded-chip bg-surface-subtle px-3 py-1 font-medium">
              {t(locale, `cp.status.${c.status}`)}
            </span>
          </div>
          <p className="text-small text-ink-muted tabular-nums">
            {c.ref} · {c.property_name} ·{" "}
            {t(locale, "cp.raised", { date: formatDayMonth(locale, c.created_at) })}
          </p>
          <p className="break-words">{c.description}</p>
          {c.has_photo && (
            <p className="text-small text-ink-muted">✓ {t(locale, "cp.photoAdded")}</p>
          )}
        </section>

        <section className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5">
          <h2 className="type-h3">{t(locale, "cp.timeline")}</h2>
          <ComplaintTimeline locale={locale} events={c.events ?? []} viewer="resident" />
        </section>

        {c.can_reopen && (
          <section className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5">
            <h2 className="type-h3">{t(locale, "cp.reopen")}</h2>
            <form action={reopenComplaintAction.bind(null, c.id)} className="flex flex-col gap-3">
              <label className="flex flex-col gap-1">
                <span className="text-ink-muted">{t(locale, "cp.reopenHint")}</span>
                <textarea
                  name="note"
                  required
                  minLength={5}
                  maxLength={500}
                  rows={3}
                  className="rounded-control border border-line-input p-3"
                />
              </label>
              <button
                type="submit"
                className="flex h-11 items-center justify-center self-start rounded-chip border border-line-input px-5 font-semibold"
              >
                {t(locale, "cp.reopenSend")}
              </button>
            </form>
          </section>
        )}
      </div>
    </PublicShell>
  );
}
