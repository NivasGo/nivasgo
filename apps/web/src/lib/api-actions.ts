import "server-only";
import type { Client } from "@nivasgo/api-client";
import { WEB_SESSION, currentUser, sessionClient } from "@nivasgo/web-session";
import { revalidatePath } from "next/cache";

export * from "@nivasgo/api-client";

/**
 * Runs an authenticated API call from a server action. Logged-out visitors get
 * { ok: false, code: "unauthenticated" } (the UI sends them to log in); pages showing requests are
 * revalidated after a successful change.
 */
export async function withSession<T extends { ok: boolean }>(
  fn: (client: Client) => Promise<T | { ok: false; code: string }>,
): Promise<T | { ok: false; code: string }> {
  if (!(await currentUser(WEB_SESSION))) return { ok: false, code: "unauthenticated" };
  try {
    const result = await fn(await sessionClient(WEB_SESSION));
    if (result.ok) {
      revalidatePath("/bookings");
      revalidatePath("/owner/requests");
    }
    return result;
  } catch {
    return { ok: false, code: "network_error" };
  }
}
