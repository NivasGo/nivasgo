import type { MetadataRoute } from "next";

// The admin console (our team, police and officials) is never indexed, on any environment. Every response
// also sends X-Robots-Tag: noindex, nofollow (packages/web-session/src/csp.ts).
export const dynamic = "force-dynamic";

export default function robots(): MetadataRoute.Robots {
  return { rules: [{ userAgent: "*", disallow: "/" }] };
}
