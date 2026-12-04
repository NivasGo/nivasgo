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

/**
 * Emergency numbers on /safety, from the web server's environment (docs/runbooks/go-live-config.md).
 * Defaults: 112 (India's single emergency number) and 181 (women's helpline). Srini confirms before launch.
 */
export function emergencyNumbers(): { police: string; women: string } {
  return {
    police: process.env.EMERGENCY_NUMBER?.trim() || "112",
    women: process.env.WOMEN_HELPLINE?.trim() || "181",
  };
}

/** A future owner-pricing note (e.g. a fee announcement), only when set; never an invented price. */
export function ownerPricingNote(): string | null {
  return process.env.OWNER_PRICING_NOTE?.trim() || null;
}

/** Support phone / WhatsApp and hours on /contact, from config. Until set, the page says "Coming soon". */
export function supportLine(): { phone: string; whatsapp: string; hours: string } {
  return {
    phone: process.env.SUPPORT_PHONE?.trim() ?? "",
    whatsapp: process.env.SUPPORT_WHATSAPP?.trim() ?? "",
    hours: process.env.SUPPORT_HOURS?.trim() ?? "",
  };
}
