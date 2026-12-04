import "server-only";
import { mySavedPlaces, type SavedPlace } from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";

/** The signed-in person's saved "Distance from" places; null for visitors (nothing is stored for them). */
export async function savedPlaces(): Promise<SavedPlace[] | null> {
  if (!(await currentUser(WEB_SESSION))) return null;
  const { data } = await mySavedPlaces({ client: await sessionClient(WEB_SESSION) });
  return data ?? [];
}
