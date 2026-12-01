import type { Metadata } from "next";
import type { ReactNode } from "react";
import { inter, notoTelugu } from "@/lib/fonts";
import { getLocale } from "@/lib/locale";
import "./globals.css";

export const metadata: Metadata = {
  title: "NivasGo Admin",
  robots: { index: false, follow: false },
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${inter.variable} ${notoTelugu.variable}`}>
      <body className="min-h-dvh bg-ground-muted antialiased">{children}</body>
    </html>
  );
}
