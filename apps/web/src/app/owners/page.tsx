import { t, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { PublicShell } from "@/components/PublicShell";
import { summaryKey, titleKey } from "@/lib/help";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "footer.owners"),
    description: t(locale, "owners.lead"),
    alternates: { canonical: "/owners" },
  };
}

// Screenshots of the real owner console (seeded demo data), taken in CI: apps/web/public/site/ci-owner-*.webp
// (packages/e2e/tests/site-artwork.spec.ts; convert with scripts/site-artwork.py).
const GET: { key: string; icon: IconName; shot: string }[] = [
  { key: "beds", icon: "pg", shot: "ci-owner-beds" },
  { key: "requests", icon: "calendar", shot: "ci-owner-dashboard" },
  { key: "rent", icon: "wallet", shot: "ci-owner-payments" },
  { key: "residents", icon: "door", shot: "ci-owner-residents" },
];
const FAQ = [
  "list-your-property",
  "get-verified",
  "update-availability",
  "how-payouts-work",
  "platform-fee",
];

/**
 * For property owners (section 3d): a hero, what they get (with real console screenshots), how listing
 * works in 3 steps, "List your property", and an FAQ drawn from the owner help articles.
 */
export default async function OwnersPage() {
  const locale = await getLocale();
  const city = await getCity();
  const k = (s: string) => t(locale, s as MessageKey);
  return (
    <PublicShell locale={locale} city={city} muted>
      <section className="bg-ink text-surface">
        <div className="page flex flex-col gap-5 py-12 md:py-16">
          <span className="text-label text-accent-on-ink">{t(locale, "home.owners.label")}</span>
          <h1 className="type-h1 max-w-[40rem]">{t(locale, "owners.title")}</h1>
          <p className="max-w-[40rem] text-lead text-on-ink-muted">{t(locale, "owners.lead")}</p>
          <div className="flex flex-wrap gap-3">
            <Link
              href="/list-your-pg"
              className="flex h-12 items-center rounded-chip bg-surface px-6 font-semibold text-ink no-underline hover:bg-surface-subtle hover:text-ink"
            >
              {t(locale, "listYourPg")}
            </Link>
            <Link
              href="/owners/pricing"
              className="flex h-12 items-center rounded-chip border border-on-ink-border px-6 font-semibold text-surface no-underline hover:bg-on-ink-line hover:text-surface"
            >
              {t(locale, "owners.pricingLink")}
            </Link>
          </div>
        </div>
      </section>

      <div className="page flex flex-col gap-section py-section">
        <section aria-labelledby="get-h" className="flex flex-col gap-6">
          <h2 id="get-h" className="type-h2">
            {t(locale, "owners.get.title")}
          </h2>
          <ul className="grid gap-6 md:grid-cols-2">
            {GET.map((g) => (
              <li
                key={g.key}
                className="flex flex-col overflow-hidden rounded-card border border-line bg-surface"
              >
                <div className="relative aspect-[8/5] border-b border-line bg-surface-subtle">
                  <Image
                    src={`/site/${g.shot}.webp`}
                    alt={t(locale, "owners.shotAlt", { name: k(`owners.get.${g.key}.title`) })}
                    fill
                    unoptimized
                    sizes="(min-width: 768px) 50vw, 100vw"
                    className="object-cover object-left-top"
                  />
                </div>
                <div className="flex gap-3 p-5">
                  <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
                    <Icon name={g.icon} size={22} />
                  </span>
                  <span className="flex flex-col gap-1">
                    <b className="font-semibold">{k(`owners.get.${g.key}.title`)}</b>
                    <span className="text-ink-muted">{k(`owners.get.${g.key}.text`)}</span>
                  </span>
                </div>
              </li>
            ))}
          </ul>
          <div className="flex gap-3 rounded-card border border-line bg-surface p-5">
            <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
              <Icon name="shield" size={22} />
            </span>
            <span className="flex flex-col gap-1">
              <b className="font-semibold">{t(locale, "owners.get.police.title")}</b>
              <span className="text-ink-muted">{t(locale, "owners.get.police.text")}</span>
            </span>
          </div>
        </section>

        <section aria-labelledby="steps-h" className="flex flex-col gap-6">
          <h2 id="steps-h" className="type-h2">
            {t(locale, "owners.steps.title")}
          </h2>
          <ol className="grid gap-4 md:grid-cols-3">
            {[1, 2, 3].map((i) => (
              <li key={i} className="flex flex-col gap-2 rounded-card bg-surface p-5">
                <span className="text-label tabular-nums text-accent-text">
                  {String(i).padStart(2, "0")}
                </span>
                <b className="type-h3">{k(`owners.steps.${i}.title`)}</b>
                <span className="text-ink-muted">{k(`owners.steps.${i}.text`)}</span>
              </li>
            ))}
          </ol>
          <Link
            href="/list-your-pg"
            className="flex h-12 items-center self-start rounded-chip bg-ink px-6 font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface"
          >
            {t(locale, "listYourPg")}
          </Link>
        </section>

        <section aria-labelledby="faq-h" className="flex max-w-[46rem] flex-col gap-4">
          <h2 id="faq-h" className="type-h2">
            {t(locale, "owners.faq.title")}
          </h2>
          <div className="flex flex-col divide-y divide-line rounded-card border border-line bg-surface">
            {FAQ.map((slug) => (
              <details key={slug} className="group">
                <summary className="flex min-h-14 cursor-pointer list-none items-center justify-between gap-4 px-5 font-semibold">
                  {t(locale, titleKey(slug))}
                  <span aria-hidden="true" className="text-ink-subtle group-open:rotate-45">
                    +
                  </span>
                </summary>
                <div className="flex flex-col gap-2 px-5 pb-5">
                  <p className="text-ink-muted">{t(locale, summaryKey(slug))}</p>
                  <Link
                    href={`/help/${slug}`}
                    className="flex min-h-11 items-center self-start font-semibold"
                  >
                    {t(locale, "help.readMore")} →
                  </Link>
                </div>
              </details>
            ))}
          </div>
        </section>
      </div>
    </PublicShell>
  );
}
