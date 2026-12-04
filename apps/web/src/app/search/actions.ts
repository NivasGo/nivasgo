"use server";

import { deleteSavedPlace, problemCode, savePlace } from "@nivasgo/api-client";
import { revalidatePath } from "next/cache";
import { withSession } from "@/lib/api-actions";

/** Save the current "Distance from" place to the account (at most 5; a point is rounded by the API). */
export async function saveDistancePlace(place: {
  city: string;
  label: string;
  locality?: string;
  landmark?: string;
  lat?: number;
  lng?: number;
}): Promise<{ ok: true } | { ok: false; code: string }> {
  return withSession(async (client) => {
    const { data, error } = await savePlace({
      client,
      body: {
        city_slug: place.city,
        label: place.label.trim().slice(0, 80),
        locality_slug: place.locality ?? null,
        landmark_slug: place.landmark ?? null,
        lat: place.lat ?? null,
        lng: place.lng ?? null,
      },
    });
    if (!data) return { ok: false as const, code: problemCode(error) };
    revalidatePath("/search");
    return { ok: true as const };
  });
}

export async function removeSavedPlace(
  id: string,
): Promise<{ ok: true } | { ok: false; code: string }> {
  return withSession(async (client) => {
    const { error, response } = await deleteSavedPlace({ client, path: { place_id: id } });
    if (!response?.ok) return { ok: false as const, code: problemCode(error) };
    revalidatePath("/search");
    return { ok: true as const };
  });
}
