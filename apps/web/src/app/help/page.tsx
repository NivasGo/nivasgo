import { t, type MessageKey } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { PublicShell } from "@/components/PublicShell";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return {
    title: t(locale, "help.title"),
    description: t(locale, "help.intro"),
    alternates: { canonical: "/help" },
  };
}

const SECTIONS: { id: string; title: MessageKey; body: MessageKey; link?: [string, MessageKey] }[] =
  [
    {
      id: "contact",
      title: "footer.contact",
      body: "help.contact.body",
      link: ["/legal/grievance", "legal.nav.grievance"],
    },
    { id: "safety", title: "footer.safety", body: "help.safety.body" },
    {
      id: "owners",
      title: "footer.ownerHelp",
      body: "help.owners.body",
      link: ["/list-your-pg", "listYourPg"],
    },
    {
      id: "owner-app",
      title: "footer.ownerApp",
      body: "help.ownerApp.body",
      link: ["/owner", "footer.owners"],
    },
    { id: "pricing", title: "footer.pricing", body: "help.pricing.body" },
  ];

/** Help: contact, safety, owner help, the owner app and pricing (the footer links here). */
export default async function HelpPage() {
  const locale = await getLocale();
  const city = await getCity();
  return (
    <PublicShell locale={locale} city={city}>
      <div className="page flex max-w-[53.75rem] flex-col gap-8 py-10">
        <header className="flex flex-col gap-2">
          <h1 className="type-h1">{t(locale, "help.title")}</h1>
          <p className="text-lead text-ink-muted">{t(locale, "help.intro")}</p>
        </header>
        {SECTIONS.map((s) => (
          <section
            key={s.id}
            id={s.id}
            aria-labelledby={`${s.id}-h`}
            className="flex scroll-mt-[calc(var(--spacing-header)+1rem)] flex-col gap-2 border-t border-line pt-6"
          >
            <h2 id={`${s.id}-h`} className="type-h3">
              {t(locale, s.title)}
            </h2>
            <p className="max-w-[68ch] text-ink-muted">{t(locale, s.body)}</p>
            {s.link && (
              <Link
                href={s.link[0]}
                className="flex min-h-11 items-center self-start font-semibold"
              >
                {t(locale, s.link[1])} →
              </Link>
            )}
          </section>
        ))}
      </div>
    </PublicShell>
  );
}
