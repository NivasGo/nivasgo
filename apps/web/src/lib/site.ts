import "server-only";
import { cookies } from "next/headers";

/**
 * Canonical origin for links in metadata, JSON-LD and the sitemap: SITE_URL, read at request time.
 * Not a NEXT_PUBLIC_* variable: those are inlined at build time, and one image serves every environment.
 */
export function siteUrl(): string {
  return (process.env.SITE_URL ?? "http://localhost:3100").replace(/\/$/, "");
}

/**
 * Search engines may index the site: production (APP_ENV, set by Terraform) on its https SITE_URL.
 * Staging runs the same image with an https SITE_URL too, so https alone is not enough.
 */
export function siteIndexable(): boolean {
  return process.env.APP_ENV === "production" && siteUrl().startsWith("https://");
}

export const CITY_COOKIE = "nivasgo-city";
export const DEFAULT_CITY = "hyderabad";

/** The visitor's chosen city (cookie set by the city picker), else Hyderabad. */
export async function getCity(): Promise<string> {
  const value = (await cookies()).get(CITY_COOKIE)?.value;
  return value && /^[a-z0-9-]{2,40}$/.test(value) ? value : DEFAULT_CITY;
}
