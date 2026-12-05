import type { Locale } from "@nivasgo/i18n";
import type { ReactNode } from "react";
import { BottomNav, type BottomTab } from "@/components/BottomNav";
import { SiteFooter } from "@/components/SiteFooter";
import { SiteHeader } from "@/components/SiteHeader";

/** Header + main + footer + phone bottom nav for tenant-facing pages. */
export function PublicShell({
  locale,
  city,
  tab,
  muted = false,
  passwordPrompt = true,
  children,
}: {
  locale: Locale;
  city: string;
  tab?: BottomTab;
  muted?: boolean;
  /** Off where the page offers "Set a password" itself. */
  passwordPrompt?: boolean;
  children: ReactNode;
}) {
  return (
    <>
      <SiteHeader locale={locale} city={city} passwordPrompt={passwordPrompt} />
      <main id="main" className={`min-h-[60dvh] pb-16 md:pb-0 ${muted ? "bg-surface-subtle" : ""}`}>
        {children}
      </main>
      <SiteFooter locale={locale} city={city} />
      <BottomNav locale={locale} active={tab} city={city} />
    </>
  );
}

/** Structured data for search engines (no personal data, no coordinates). */
export function JsonLd({ data }: { data: object }) {
  return (
    <script
      type="application/ld+json"
      // JSON.stringify escapes quotes; "<" is escaped so the script cannot be closed early.
      dangerouslySetInnerHTML={{ __html: JSON.stringify(data).replace(/</g, "\\u003c") }}
    />
  );
}
