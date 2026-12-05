import type { Me } from "@nivasgo/api-client";
import { ADMIN_SESSION, currentUser } from "@nivasgo/web-session";
import { redirect } from "next/navigation";

type Stage = "enrol" | "verify" | "ready";

/**
 * Admin pages: logged in, then TOTP enrolled, then TOTP verified in this session. With TOTP_REQUIRED=false
 * (local and QA only; production refuses it) there is no authenticator step: straight to the console.
 */
export async function requireAdmin(stage: Stage): Promise<Me> {
  const user = await currentUser(ADMIN_SESSION);
  if (!user) redirect("/login");
  if (user.mfa.qa_off) {
    if (stage !== "ready") redirect("/dashboard");
    return user;
  }
  const { enrolled, satisfied } = user.mfa;
  if (!enrolled && stage !== "enrol") redirect("/mfa/enroll");
  if (enrolled && !satisfied && stage !== "verify") redirect("/mfa/verify");
  if (satisfied && stage !== "ready") redirect("/dashboard");
  return user;
}
