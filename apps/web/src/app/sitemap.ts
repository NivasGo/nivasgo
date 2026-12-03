import { sitemapData } from "@nivasgo/api-client";
import type { MetadataRoute } from "next";
import { publicClient } from "@/lib/api";
import { ALL_PLACES_PATH, KIND_PATH } from "@/lib/kinds";
import { siteUrl } from "@/lib/site";

// Rendered per request from SITE_URL (runtime), never prerendered at build time (the build has no API and
// no environment); the API call itself is cached for an hour (publicClient(3600)).
export const dynamic = "force-dynamic";

const LEGAL_PAGES = ["/legal/terms", "/legal/privacy", "/legal/refunds", "/legal/grievance"];
const AUDIENCE_SLUG = { girls: "girls", boys: "boys", coed: "coliving" } as const;

/** Home, the legal pages, city pages (all places and each type: /places, /pgs, /hostels, /co-living, /student-housing), locality pages (+ girls/boys/co-living where listings exist), fresh listings. */
export default async function sitemap(): Promise<MetadataRoute.Sitemap> {
  const site = siteUrl();
  const { data } = await sitemapData({ client: publicClient(3600) });
  if (!data) return [{ url: `${site}/` }];
  return [
    { url: `${site}/`, changeFrequency: "daily", priority: 1 },
    ...LEGAL_PAGES.map((path) => ({
      url: `${site}${path}`,
      changeFrequency: "monthly" as const,
      priority: 0.2,
    })),
    ...data.cities.flatMap((c) =>
      [ALL_PLACES_PATH, ...Object.values(KIND_PATH)].map((prefix) => ({
        url: `${site}/${prefix}/${c}`,
        changeFrequency: "daily" as const,
        priority: 0.9,
      })),
    ),
    ...data.localities.flatMap((l) => [
      {
        url: `${site}/pg/${l.city_slug}/${l.slug}`,
        changeFrequency: "daily" as const,
        priority: 0.8,
      },
      ...l.genders.map((g) => ({
        url: `${site}/pg/${l.city_slug}/${l.slug}/${AUDIENCE_SLUG[g]}`,
        changeFrequency: "daily" as const,
        priority: 0.7,
      })),
    ]),
    ...data.listings.map((l) => ({
      url: `${site}/listing/${l.slug}`,
      lastModified: new Date(l.updated_at),
      changeFrequency: "daily" as const,
      priority: 0.6,
    })),
  ];
}
