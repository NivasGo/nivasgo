import type { ListingCard } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";
import type { Metadata } from "next";
import Link from "next/link";
import { notFound } from "next/navigation";
import { JsonLd, PublicShell } from "@/components/PublicShell";
import { SearchResults, type Crumb } from "@/components/SearchResults";
import { getLocale } from "@/lib/locale";
import { cityInfo, getLocalities, localityInfo, nameIn } from "@/lib/places";
import { AUDIENCE_SLUGS, type Audience, type SearchQuery } from "@/lib/search";
import { siteUrl } from "@/lib/site";

/**
 * Indexable landing pages: /pg/{city}, /pg/{city}/{locality}, /pg/{city}/{locality}/{girls|boys|coliving}.
 * First page of results with metadata, breadcrumbs and ItemList JSON-LD. Filtering or paging
 * continues on /search (noindex).
 */
export type SeoParams = { city: string; locality?: string; audience?: string };

async function resolve(p: SeoParams, locale: Locale) {
  const city = await cityInfo(p.city);
  if (!city) notFound();
  const locality = p.locality ? await localityInfo(p.city, p.locality) : null;
  if (p.locality && !locality) notFound();
  const audience: Audience | undefined = p.audience ? AUDIENCE_SLUGS[p.audience] : undefined;
  if (p.audience && !audience) notFound();
  const cityName = nameIn(locale, city);
  const place = locality ? nameIn(locale, locality) : cityName;
  const title = audience
    ? t(locale, `search.titleIn.${audience}`, { place })
    : locality
      ? t(locale, "search.titleIn.any", { place })
      : t(locale, "home.titleCity", { city: cityName });
  const path = `/pg/${p.city}${p.locality ? `/${p.locality}` : ""}${p.audience ? `/${p.audience}` : ""}`;
  return { city, locality, audience, cityName, place, title, path };
}

export async function seoMetadata(p: SeoParams): Promise<Metadata> {
  const locale = await getLocale();
  const r = await resolve(p, locale);
  const count = r.locality ? r.locality.listings : r.city.listings;
  return {
    title: r.title,
    description: t(locale, "seo.cityDescription", { count, city: r.place }),
    alternates: { canonical: `${siteUrl()}${r.path}` },
    // Pages without listings are thin content: keep them out of the index until they have some.
    robots: count > 0 ? undefined : { index: false, follow: true },
    openGraph: { title: r.title, url: `${siteUrl()}${r.path}` },
  };
}

export async function SeoPage({ params }: { params: SeoParams }) {
  const locale = await getLocale();
  const r = await resolve(params, locale);
  const query: SearchQuery = {
    city: params.city,
    locality: params.locality,
    gender: r.audience,
    limit: 20,
  };
  const crumbs: Crumb[] = [
    { href: "/", label: t(locale, "nav.home") },
    { href: `/pg/${params.city}`, label: t(locale, "breadcrumb.pgInCity", { city: r.cityName }) },
    ...(r.locality ? [{ href: `/pg/${params.city}/${params.locality}`, label: r.place }] : []),
    ...(r.audience ? [{ label: r.title }] : []),
  ];
  crumbs[crumbs.length - 1] = { label: crumbs[crumbs.length - 1]?.label ?? r.title };
  const nearby = r.locality ? [] : (await getLocalities(params.city)).filter((l) => l.listings > 0);
  const site = siteUrl();

  const itemList = (items: ListingCard[]) => (
    <JsonLd
      data={{
        "@context": "https://schema.org",
        "@type": "ItemList",
        name: r.title,
        itemListElement: items.map((i, n) => ({
          "@type": "ListItem",
          position: n + 1,
          url: `${site}/listing/${i.slug}`,
          name: i.name,
        })),
      }}
    />
  );

  return (
    <PublicShell locale={locale} city={params.city} tab="search" muted>
      <JsonLd
        data={{
          "@context": "https://schema.org",
          "@type": "BreadcrumbList",
          itemListElement: crumbs.map((c, n) => ({
            "@type": "ListItem",
            position: n + 1,
            name: c.label,
            item: c.href ? `${site}${c.href}` : `${site}${r.path}`,
          })),
        }}
      />
      <SearchResults
        locale={locale}
        query={query}
        title={() => r.title}
        crumbs={crumbs}
        strict
        after={(items) => itemList(items)}
      />
      {nearby.length > 0 && (
        <section className="mx-auto max-w-[1240px] px-4 pb-10 sm:px-6">
          <h2 className="mb-3 text-[18px] font-bold">{t(locale, "home.popularLocalities")}</h2>
          <ul className="grid grid-cols-2 gap-2 sm:grid-cols-4 lg:grid-cols-6">
            {nearby.map((l) => (
              <li key={l.slug}>
                <Link
                  href={`/pg/${params.city}/${l.slug}`}
                  className="flex min-h-11 flex-col justify-center rounded-card-sm border border-line bg-ground px-3 py-2 text-ink-900 no-underline"
                >
                  <b className="font-semibold">{nameIn(locale, l)}</b>
                  <span className="text-caption text-ink-600">
                    {l.listings === 1
                      ? t(locale, "home.pgCountOne")
                      : t(locale, "home.pgCount", { count: l.listings })}
                  </span>
                </Link>
              </li>
            ))}
          </ul>
        </section>
      )}
    </PublicShell>
  );
}
