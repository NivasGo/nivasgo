import type { MetadataRoute } from "next";
import { webRobotsDisallow } from "@nivasgo/web-session/csp";
import { siteIndexable, siteUrl } from "@/lib/site";

// Rendered per request from SITE_URL and APP_ENV (runtime), never prerendered at build time.
export const dynamic = "force-dynamic";

/**
 * Public pages are crawlable; accounts, owner console, sign-in, pay links, filtered search and APIs are not
 * (the same list sends X-Robots-Tag: packages/web-session/src/csp.ts).
 */
export default function robots(): MetadataRoute.Robots {
  const production = siteIndexable();
  return {
    rules: production
      ? [
          {
            userAgent: "*",
            allow: "/",
            disallow: webRobotsDisallow(),
          },
        ]
      : [{ userAgent: "*", disallow: "/" }], // never index local or staging sites
    sitemap: `${siteUrl()}/sitemap.xml`,
  };
}
