"use client";

import Link from "next/link";
import { useId, useState, useSyncExternalStore } from "react";
import { Icon, type IconName } from "@/components/icons";

export type HelpArticle = { slug: string; title: string; summary: string };
export type HelpTopic = {
  id: string;
  audience: "tenant" | "owner";
  icon: IconName;
  title: string;
  articles: HelpArticle[];
};

/**
 * The help centre's interactive part: a search box over article titles and summaries (in the page's
 * language, all in the browser), two tabs ("Looking for a place" | "Property owners") and the topic cards
 * with their top three questions. /help#owners (and the owner anchors) opens the owners tab.
 */
export function HelpCentre({
  topics,
  labels,
  ownerExtras,
}: {
  topics: HelpTopic[];
  labels: {
    search: string;
    placeholder: string;
    none: string;
    count: string;
    tabs: string;
    tenant: string;
    owner: string;
  };
  ownerExtras?: React.ReactNode;
}) {
  const id = useId();
  const [q, setQ] = useState("");
  const [chosen, setTab] = useState<"tenant" | "owner" | null>(null);
  const ownerHash = useSyncExternalStore(
    (onChange) => {
      window.addEventListener("hashchange", onChange);
      return () => window.removeEventListener("hashchange", onChange);
    },
    () => /^#(owners|owner-app|pricing)$/.test(window.location.hash),
    () => false,
  );
  const tab = chosen ?? (ownerHash ? "owner" : "tenant");

  const words = q.toLowerCase().split(/\s+/).filter(Boolean);
  const all = topics.flatMap((t) => t.articles);
  const hits = words.length
    ? all.filter((a) => {
        const text = `${a.title} ${a.summary}`.toLowerCase();
        return words.every((w) => text.includes(w));
      })
    : [];

  return (
    <div className="flex flex-col gap-8">
      <div role="search" className="flex flex-col gap-2">
        <label htmlFor={`${id}-q`} className="sr-only">
          {labels.search}
        </label>
        <div className="flex min-h-14 items-center gap-3 rounded-control border border-line-input bg-surface px-4 focus-within:border-ink">
          <Icon name="search" size={20} />
          <input
            id={`${id}-q`}
            type="search"
            value={q}
            onChange={(e) => setQ(e.target.value.slice(0, 80))}
            placeholder={labels.placeholder}
            className="min-w-0 flex-1 self-stretch bg-transparent text-value outline-none placeholder:text-ink-subtle"
          />
        </div>
        {words.length > 0 && (
          <div aria-live="polite" className="flex flex-col gap-2 pt-2">
            {hits.length === 0 ? (
              <p className="text-ink-muted">{labels.none.replace("{q}", q.trim())}</p>
            ) : (
              <>
                <p className="text-small text-ink-muted">
                  {labels.count.replace("{n}", String(hits.length))}
                </p>
                <ul className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface">
                  {hits.map((a) => (
                    <li key={a.slug}>
                      <Link
                        href={`/help/${a.slug}`}
                        className="flex min-h-12 flex-col justify-center px-4 py-3 text-ink no-underline hover:bg-surface-subtle hover:text-ink"
                      >
                        <span className="font-semibold">{a.title}</span>
                        <span className="text-small text-ink-muted">{a.summary}</span>
                      </Link>
                    </li>
                  ))}
                </ul>
              </>
            )}
          </div>
        )}
      </div>

      <div className="flex flex-col gap-5">
        <div role="tablist" aria-label={labels.tabs} className="flex gap-2 border-b border-line">
          {(["tenant", "owner"] as const).map((a) => (
            <button
              key={a}
              id={`${id}-tab-${a}`}
              type="button"
              role="tab"
              aria-selected={tab === a}
              aria-controls={`${id}-panel-${a}`}
              onClick={() => setTab(a)}
              className={`min-h-12 border-b-[3px] px-3 font-semibold ${
                tab === a
                  ? "border-accent text-ink"
                  : "border-transparent text-ink-muted hover:text-ink"
              }`}
            >
              {a === "tenant" ? labels.tenant : labels.owner}
            </button>
          ))}
        </div>
        {(["tenant", "owner"] as const).map((a) => (
          <div
            key={a}
            id={`${id}-panel-${a}`}
            role="tabpanel"
            aria-labelledby={`${id}-tab-${a}`}
            hidden={tab !== a}
            className="flex flex-col gap-4"
          >
            <ul className="grid gap-4 md:grid-cols-2">
              {topics
                .filter((t) => t.audience === a)
                .map((t) => (
                  <li
                    key={t.id}
                    id={t.id}
                    className="flex flex-col gap-3 rounded-card border border-line bg-surface p-5"
                  >
                    <div className="flex items-center gap-3">
                      <span className="flex size-11 items-center justify-center rounded-control bg-accent-tint text-accent">
                        <Icon name={t.icon} size={22} />
                      </span>
                      <h2 className="type-h3">{t.title}</h2>
                    </div>
                    <ul className="flex flex-col">
                      {t.articles.map((art) => (
                        <li key={art.slug}>
                          <Link
                            href={`/help/${art.slug}`}
                            className="flex min-h-11 items-start gap-2 py-2.5 text-ink no-underline hover:underline"
                          >
                            <Icon
                              name="chevron-right"
                              size={16}
                              className="mt-1 shrink-0 text-ink-subtle"
                            />
                            {art.title}
                          </Link>
                        </li>
                      ))}
                    </ul>
                  </li>
                ))}
            </ul>
            {a === "owner" && ownerExtras}
          </div>
        ))}
      </div>
    </div>
  );
}
