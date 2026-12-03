import { t } from "@nivasgo/i18n";
import type { Metadata } from "next";
import { PublicShell } from "@/components/PublicShell";
import { SearchResults } from "@/components/SearchResults";
import { getLocale } from "@/lib/locale";
import { cityInfo, nameIn } from "@/lib/places";
import { toApiQuery } from "@/lib/search";

type Params = Record<string, string | string[] | undefined>;

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  // Filtered result pages are not indexed; the /pg pages are the canonical, indexable versions.
  return { title: t(locale, "search"), robots: { index: false, follow: true } };
}

const one = (v: string | string[] | undefined) => (Array.isArray(v) ? v[0] : v);

// Search results (docs/design/screens/web/Search.dc.html).
export default async function SearchPage({ searchParams }: { searchParams: Promise<Params> }) {
  const params = await searchParams;
  const locale = await getLocale();
  const query = toApiQuery(params);
  const near = one(params.near)?.slice(0, 80);
  const view = one(params.view) === "map" ? "map" : undefined;
  const audience = query.kind === "hostel" ? "hostel" : (query.gender ?? "any");
  const city = await cityInfo(query.city);
  const cityName = city ? nameIn(locale, city) : query.city;

  return (
    <PublicShell locale={locale} city={query.city} tab="search" muted>
      <SearchResults
        locale={locale}
        query={query}
        near={near}
        view={view}
        title={(anchor) =>
          anchor
            ? t(locale, `search.titleIn.${audience}`, { place: anchor })
            : query.q
              ? `“${query.q}”`
              : t(locale, "search.titleCity", { city: cityName })
        }
        crumbs={[
          { href: "/", label: t(locale, "nav.home") },
          {
            href: `/places/${query.city}`,
            label: t(locale, "breadcrumb.pgInCity", { city: cityName }),
          },
          { label: t(locale, "search") },
        ]}
      />
    </PublicShell>
  );
}
