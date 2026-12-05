import { t, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { emergencyNumbers, getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "footer.safety"),
    description: t(locale, "safety.lead"),
    alternates: { canonical: "/safety" },
  };
}

const CHECKS: { key: string; icon: IconName }[] = [
  { key: "police", icon: "warden" },
  { key: "fire", icon: "alert" },
  { key: "trade", icon: "office" },
  { key: "food", icon: "meals" },
  { key: "building", icon: "door" },
  { key: "cctv", icon: "camera" },
];
const BEFORE: { key: string; icon: IconName }[] = [
  { key: "location", icon: "pin" },
  { key: "visit", icon: "eye" },
  { key: "pay", icon: "wallet" },
];

/**
 * Safety (section 3c): how a place is verified (the six checks), what you see before you pay, tips for a
 * visit, reporting a problem, and emergency numbers from config.
 */
export default async function SafetyPage() {
  const locale = await getLocale();
  const city = await getCity();
  const n = emergencyNumbers();
  const k = (s: string) => t(locale, s as MessageKey);
  return (
    <PublicShell locale={locale} city={city} muted>
      <div className="page flex flex-col gap-section py-10 md:py-14">
        <header className="flex max-w-[46rem] flex-col gap-3">
          <p className="flex items-center gap-2 text-label text-accent-text">
            <Icon name="shield" size={16} />
            {t(locale, "footer.safety")}
          </p>
          <h1 className="type-h1">{t(locale, "safety.title")}</h1>
          <p className="text-lead text-ink-muted">{t(locale, "safety.lead")}</p>
        </header>

        <section aria-labelledby="verify-h" className="flex flex-col gap-5">
          <div className="flex max-w-[46rem] flex-col gap-1">
            <h2 id="verify-h" className="type-h2">
              {t(locale, "safety.verify.title")}
            </h2>
            <p className="text-ink-muted">{t(locale, "safety.verify.sub")}</p>
          </div>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {CHECKS.map((c) => (
              <li key={c.key} className="flex gap-4 rounded-card border border-line bg-surface p-5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
                  <Icon name={c.icon} size={22} />
                </span>
                <span className="flex flex-col gap-1">
                  <b className="font-semibold">{k(`safety.check.${c.key}.title`)}</b>
                  <span className="text-small text-ink-muted">
                    {k(`safety.check.${c.key}.text`)}
                  </span>
                </span>
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="before-h" className="flex flex-col gap-5">
          <h2 id="before-h" className="type-h2">
            {t(locale, "safety.before.title")}
          </h2>
          <ul className="grid gap-4 md:grid-cols-3">
            {BEFORE.map((b) => (
              <li key={b.key} className="flex flex-col gap-2 rounded-card bg-surface p-5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
                  <Icon name={b.icon} size={22} />
                </span>
                <b className="font-semibold">{k(`safety.before.${b.key}.title`)}</b>
                <span className="text-ink-muted">{k(`safety.before.${b.key}.text`)}</span>
              </li>
            ))}
          </ul>
        </section>

        <div className="grid gap-section lg:grid-cols-2 lg:gap-8">
          <section
            aria-labelledby="tips-h"
            className="flex flex-col gap-4 rounded-panel bg-surface p-6 md:p-8"
          >
            <h2 id="tips-h" className="type-h2">
              {t(locale, "safety.tips.title")}
            </h2>
            <ul className="flex flex-col gap-3">
              {[1, 2, 3, 4, 5, 6].map((i) => (
                <li key={i} className="flex gap-3">
                  <Icon name="check" size={20} className="mt-0.5 shrink-0 text-available" />
                  {k(`safety.tips.${i}`)}
                </li>
              ))}
            </ul>
          </section>
          <div className="flex flex-col gap-section lg:gap-8">
            <section
              aria-labelledby="report-h"
              className="flex flex-col items-start gap-3 rounded-panel bg-surface p-6 md:p-8"
            >
              <h2 id="report-h" className="type-h2">
                {t(locale, "safety.report.title")}
              </h2>
              <p className="text-ink-muted">{t(locale, "safety.report.text")}</p>
              <Link
                href="/bookings"
                className="flex h-12 items-center rounded-chip bg-ink px-6 font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface"
              >
                {t(locale, "safety.report.cta")}
              </Link>
            </section>
            <section
              aria-labelledby="emergency-h"
              className="flex flex-col gap-4 rounded-panel bg-ink p-6 text-surface md:p-8"
            >
              <div className="flex flex-col gap-1">
                <h2 id="emergency-h" className="type-h2">
                  {t(locale, "safety.emergency.title")}
                </h2>
                <p className="text-on-ink-muted">{t(locale, "safety.emergency.text")}</p>
              </div>
              <ul className="grid gap-3 sm:grid-cols-2">
                {(
                  [
                    ["safety.emergency.police", n.police],
                    ["safety.emergency.women", n.women],
                  ] as const
                ).map(([key, num]) => (
                  <li key={key}>
                    <a
                      href={`tel:${num}`}
                      className="flex min-h-16 flex-col justify-center rounded-control border border-on-ink-border px-4 py-2 text-surface no-underline hover:bg-on-ink-line hover:text-surface"
                    >
                      <span className="type-h2 tabular-nums">{num}</span>
                      <span className="text-small text-on-ink-muted">{t(locale, key)}</span>
                    </a>
                  </li>
                ))}
              </ul>
            </section>
          </div>
        </div>
      </div>
    </PublicShell>
  );
}
