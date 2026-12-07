import "server-only";
import { listCities, listLocalities } from "@nivasgo/api-client";
import type { Locale } from "@nivasgo/i18n";
import type { CityOption } from "@/components/owner/PropertyFields";
import { publicClient } from "@/lib/api";

/** Cities and their localities for a property form (onboarding, Add property), the chosen city first. */
export async function cityOptions(locale: Locale, first?: string | null): Promise<CityOption[]> {
  const client = publicClient(3600);
  const { data: cities } = await listCities({ client });
  const options: CityOption[] = await Promise.all(
    (cities ?? []).map(async (c) => {
      const { data } = await listLocalities({ client, path: { city: c.slug } });
      return {
        slug: c.slug,
        name: locale === "te" && c.name_te ? c.name_te : c.name,
        localities: (data ?? []).map((l) => ({
          slug: l.slug,
          name: locale === "te" && l.name_te ? l.name_te : l.name,
        })),
      };
    }),
  );
  return options.sort((a, b) => (a.slug === first ? -1 : b.slug === first ? 1 : 0));
}
