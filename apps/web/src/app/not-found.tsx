import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { StatusPage } from "@/components/StatusPage";
import { getLocale } from "@/lib/locale";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "notFound.title"), robots: { index: false } };
}

/** 404: the logo, a plain message, Go to home and Search places (no API calls). */
export default async function NotFound() {
  const locale = await getLocale();
  return (
    <StatusPage
      locale={locale}
      icon="search"
      title={t(locale, "notFound.title")}
      body={t(locale, "notFound.body")}
    />
  );
}
