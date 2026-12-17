import "server-only";
import { authOptions } from "@nivasgo/api-client";
import { publicClient } from "@/lib/api";

/**
 * Whether mobile login, mobile sign-up and SMS codes are on (MOBILE_LOGIN_ENABLED, docs/adr/0036 §2). Off (the
 * default, and whenever the API can't be asked) the screens offer email + password only.
 */
export async function mobileLoginEnabled(): Promise<boolean> {
  const { data } = await authOptions({ client: publicClient(60) });
  return data?.mobile_login === true;
}
