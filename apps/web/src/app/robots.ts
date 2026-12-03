import type { MetadataRoute } from "next";
import { siteIndexable, siteUrl } from "@/lib/site";

// Rendered per request from SITE_URL and APP_ENV (runtime), never prerendered at build time.
export const dynamic = "force-dynamic";

/** Public pages are crawlable; accounts, owner console, filtered search and APIs are not. */
export default function robots(): MetadataRoute.Robots {
  const production = siteIndexable();
  return {
    rules: production
      ? [
          {
            userAgent: "*",
            allow: "/",
            disallow: ["/owner", "/login", "/shortlist", "/search", "/api/"],
          },
        ]
      : [{ userAgent: "*", disallow: "/" }], // never index local or staging sites
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
