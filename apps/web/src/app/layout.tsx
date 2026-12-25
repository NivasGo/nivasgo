import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { tokens } from "@nivasgo/ui-tokens";
import { InputModality } from "@/components/ui/InputModality";
import { getLocale } from "@/lib/locale";
import { siteUrl } from "@/lib/site";
import "./globals.css";

// SITE_URL is read per request (not at build time): one image serves staging and production.
export function generateMetadata(): Metadata {
  return {
    metadataBase: new URL(siteUrl()),
    title: { default: "NivasGo", template: "%s · NivasGo" },
    description: "Verified PGs and hostels with beds available now. No brokerage.",
    openGraph: { siteName: "NivasGo", type: "website", locale: "en_IN" },
    formatDetection: { telephone: false },
  };
}

export const viewport: Viewport = {
  themeColor: tokens.color.ink,
  width: "device-width",
  initialScale: 1,
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale}>
      <body className="min-h-dvh bg-surface antialiased">
        <InputModality />
        {children}
      </body>
    </html>
  );
}
