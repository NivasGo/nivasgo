import "server-only";
import {
  listCities,
  listLocalities,
  type CitySummary,
  type LocalitySummary,
} from "@nivasgo/api-client";
import type { Locale } from "@nivasgo/i18n";
import { cache } from "react";
import { publicClient } from "@/lib/api";

export const getCities = cache(async (): Promise<CitySummary[]> => {
  const { data } = await listCities({ client: publicClient(600) });
  return data ?? [];
});

export const getLocalities = cache(async (city: string): Promise<LocalitySummary[]> => {
  const { data } = await listLocalities({ client: publicClient(600), path: { city } });
  return data ?? [];
});

export async function cityInfo(slug: string): Promise<CitySummary | null> {
  return (await getCities()).find((c) => c.slug === slug) ?? null;
}

export async function localityInfo(city: string, slug: string): Promise<LocalitySummary | null> {
  return (await getLocalities(city)).find((l) => l.slug === slug) ?? null;
}

export function nameIn(locale: Locale, x: { name: string; name_te?: string | null }): string {
  return locale === "te" && x.name_te ? x.name_te : x.name;
}
