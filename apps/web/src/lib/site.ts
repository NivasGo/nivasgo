import "server-only";
import { cookies } from "next/headers";

/** Canonical origin for links in metadata, JSON-LD and the sitemap. */
export function siteUrl(): string {
  return (process.env.NEXT_PUBLIC_SITE_URL ?? "http://localhost:3100").replace(/\/$/, "");
}

export const CITY_COOKIE = "nivasgo-city";
export const DEFAULT_CITY = "hyderabad";

/** The visitor's chosen city (cookie set by the city picker), else Hyderabad. */
export async function getCity(): Promise<string> {
  const value = (await cookies()).get(CITY_COOKIE)?.value;
  return value && /^[a-z0-9-]{2,40}$/.test(value) ? value : DEFAULT_CITY;
}
