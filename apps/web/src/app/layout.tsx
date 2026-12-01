import type { Metadata, Viewport } from "next";
import type { ReactNode } from "react";
import { inter, notoTelugu } from "@/lib/fonts";
import { getLocale } from "@/lib/locale";
import "./globals.css";

const site = (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3100").replace(/\/$/, "");

export const metadata: Metadata = {
  metadataBase: new URL(site),
  title: { default: "NivasGo", template: "%s · NivasGo" },
  description: "Verified PGs and hostels with beds available now. No brokerage.",
  openGraph: { siteName: "NivasGo", type: "website", locale: "en_IN" },
  formatDetection: { telephone: false },
};

export const viewport: Viewport = { themeColor: "#0F5C55", width: "device-width", initialScale: 1 };

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${inter.variable} ${notoTelugu.variable}`}>
      <body className="min-h-dvh bg-ground antialiased">{children}</body>
    </html>
  );
}
