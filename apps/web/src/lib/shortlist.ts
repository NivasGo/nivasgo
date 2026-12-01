import "server-only";
import { shortlistIds } from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";

/** Ids the signed-in person has shortlisted (empty for visitors or on error). */
export async function savedIds(): Promise<Set<string>> {
  if (!(await currentUser(WEB_SESSION))) return new Set();
  const { data } = await shortlistIds({ client: await sessionClient(WEB_SESSION) });
  return new Set(data?.property_ids ?? []);
}
