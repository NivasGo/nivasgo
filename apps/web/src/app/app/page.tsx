import { t, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Image from "next/image";
import Link from "next/link";
import { Icon, type IconName } from "@/components/icons";
import { PublicShell } from "@/components/PublicShell";
import { WaitlistForm } from "@/components/WaitlistForm";
import { turnstileSiteKey } from "@/lib/turnstile";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "footer.ownerApp"),
    description: t(locale, "app.lead"),
    alternates: { canonical: "/app" },
  };
}

const FEATURES: { key: string; icon: IconName }[] = [
  { key: "beds", icon: "pg" },
  { key: "requests", icon: "calendar" },
  { key: "movein", icon: "door" },
  { key: "rent", icon: "wallet" },
  { key: "offline", icon: "refresh" },
];
// Real screenshots from the Android emulator in CI (owner mode, seeded demo data): apps/web/public/site/ci-app-*.webp
// (apps/mobile/.maestro/owner.yaml; convert with scripts/site-artwork.py).
const SHOTS: { file: string; name: MessageKey }[] = [
  { file: "ci-app-owner-home", name: "oc.nav.dashboard" },
  { file: "ci-app-owner-beds", name: "oc.nav.beds" },
  { file: "ci-app-owner-requests", name: "owner.requestsTitle" },
];

/**
 * The owner app (section 3e): what it does, real screenshots, and the store badges, disabled with "Coming
 * soon" until the apps are in the stores. Until then the owner console on the web does the same.
 */
export default async function AppPage() {
  const locale = await getLocale();
  const city = await getCity();
  return (
    <PublicShell locale={locale} city={city} muted>
      <div className="page flex flex-col gap-section py-10 md:py-14">
        <section className="grid items-center gap-10 lg:grid-cols-[1fr_auto]">
          <div className="flex max-w-[40rem] flex-col gap-5">
            <p className="text-label text-accent-text">{t(locale, "footer.ownerApp")}</p>
            <h1 className="type-h1">{t(locale, "app.title")}</h1>
            <p className="text-lead text-ink-muted">{t(locale, "app.lead")}</p>
            <div
              className="flex flex-wrap gap-3"
              role="group"
              aria-label={t(locale, "footer.apps")}
            >
              {(["apple", "google"] as const).map((s) => (
                <span
                  key={s}
                  aria-disabled="true"
                  className="flex min-h-12 flex-col justify-center rounded-control border border-line-input bg-surface px-4 text-ink-muted"
                >
                  <span className="font-semibold text-ink">{t(locale, `app.store.${s}`)}</span>
                  <span className="text-label">{t(locale, "app.soon")}</span>
                </span>
              ))}
            </div>
            <p className="text-ink-muted">{t(locale, "app.storesSoon")}</p>
            <section
              aria-labelledby="notify-h"
              className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5"
            >
              <h2 id="notify-h" className="type-h3">
                {t(locale, "app.notify.title")}
              </h2>
              <WaitlistForm locale={locale} siteKey={turnstileSiteKey()} />
            </section>
            <Link
              href="/owner"
              className="flex h-12 items-center self-start rounded-chip bg-ink px-6 font-semibold text-surface no-underline hover:bg-ink-hover hover:text-surface"
            >
              {t(locale, "app.openConsole")}
            </Link>
          </div>
          <ul className="flex gap-4 overflow-x-auto pb-2 [scrollbar-width:none]">
            {SHOTS.map((s) => (
              <li
                key={s.file}
                className="relative aspect-[9/19] w-[11rem] shrink-0 overflow-hidden rounded-panel border-4 border-ink bg-surface md:w-[12.5rem]"
              >
                <Image
                  src={`/site/${s.file}.webp`}
                  alt={t(locale, "app.shotAlt", { name: t(locale, s.name) })}
                  fill
                  unoptimized
                  sizes="200px"
                  className="object-cover object-top"
                />
              </li>
            ))}
          </ul>
        </section>

        <section aria-labelledby="features-h" className="flex flex-col gap-5">
          <h2 id="features-h" className="type-h2">
            {t(locale, "app.features")}
          </h2>
          <ul className="grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
            {FEATURES.map((f) => (
              <li key={f.key} className="flex gap-4 rounded-card border border-line bg-surface p-5">
                <span className="flex size-11 shrink-0 items-center justify-center rounded-control bg-accent-tint text-accent">
                  <Icon name={f.icon} size={22} />
                </span>
                <span className="text-ink">{t(locale, `app.f.${f.key}` as MessageKey)}</span>
              </li>
            ))}
          </ul>
        </section>
      </div>
    </PublicShell>
  );
}
