import type { Metadata } from "next";
import type { ReactNode } from "react";
import { inter, notoTelugu } from "@/lib/fonts";
import { getLocale } from "@/lib/locale";
import "./globals.css";

export const metadata: Metadata = {
  title: "NivasGo — PGs and hostels in Hyderabad",
  description: "Verified PGs and hostels with beds available now. No brokerage.",
};

export default async function RootLayout({ children }: { children: ReactNode }) {
  const locale = await getLocale();
  return (
    <html lang={locale} className={`${inter.variable} ${notoTelugu.variable}`}>
      <body className="min-h-dvh bg-ground antialiased">{children}</body>
    </html>
  );
}
