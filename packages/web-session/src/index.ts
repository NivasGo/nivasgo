/**
 * Server-side session helpers for Server Components and Server Actions (BFF, docs/adr/0013).
 * Tokens are stored only in httpOnly cookies and used only on the server; browser JavaScript
 * never sees them. Cookies can be written only from Server Actions, Route Handlers and the proxy.
 */
import { cookies } from "next/headers";
import {
  createApiClient,
  logout,
  me,
  type AuthResult,
  type Client,
  type Me,
} from "@nivasgo/api-client";
import { apiUrl, cookieOptions, type SessionConfig } from "./config";

export { ADMIN_SESSION, WEB_SESSION, apiUrl, type SessionConfig } from "./config";

/** Server Actions only: store the tokens returned by verifyOtp / refresh. */
export async function storeSession(config: SessionConfig, result: AuthResult): Promise<void> {
  const jar = await cookies();
  jar.set(
    config.accessCookie,
    result.access_token,
    cookieOptions(config, result.access_token_expires_at),
  );
  jar.set(
    config.refreshCookie,
    result.refresh_token,
    cookieOptions(config, result.refresh_token_expires_at),
  );
}

/** Server Actions only: revoke the session at the API and drop the cookies. */
export async function endSession(config: SessionConfig): Promise<void> {
  const jar = await cookies();
  const token = jar.get(config.accessCookie)?.value;
  if (token) await logout({ client: createApiClient(apiUrl(), undefined, token) });
  jar.delete(config.accessCookie);
  jar.delete(config.refreshCookie);
}

/** An API client authenticated as the current visitor (or anonymous). */
export async function sessionClient(config: SessionConfig): Promise<Client> {
  const token = (await cookies()).get(config.accessCookie)?.value;
  return createApiClient(apiUrl(), undefined, token);
}

/** The logged-in user, or null. The proxy refreshes tokens before pages render. */
export async function currentUser(config: SessionConfig): Promise<Me | null> {
  const token = (await cookies()).get(config.accessCookie)?.value;
  if (!token) return null;
  const { data } = await me({ client: createApiClient(apiUrl(), undefined, token) });
  return data ?? null;
}

export function hasRole(user: Me | null, ...roles: Me["grants"][number]["role"][]): boolean {
  return !!user?.grants.some((g) => roles.includes(g.role));
}
