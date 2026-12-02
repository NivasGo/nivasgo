import type { MetadataRoute } from "next";
import { siteUrl } from "@/lib/site";

/** Public pages are crawlable; accounts, owner console, filtered search and APIs are not. */
export default function robots(): MetadataRoute.Robots {
  const production = process.env.NEXT_PUBLIC_SITE_URL?.startsWith("https://") ?? false;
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
