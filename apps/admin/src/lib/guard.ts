import type { Me } from "@nivasgo/api-client";
import { ADMIN_SESSION, currentUser } from "@nivasgo/web-session";
import { redirect } from "next/navigation";

type Stage = "enrol" | "verify" | "ready";

/** Admin pages: logged in, then TOTP enrolled, then TOTP verified in this session. */
export async function requireAdmin(stage: Stage): Promise<Me> {
  const user = await currentUser(ADMIN_SESSION);
  if (!user) redirect("/login");
  const { enrolled, satisfied } = user.mfa;
  if (!enrolled && stage !== "enrol") redirect("/mfa/enroll");
  if (enrolled && !satisfied && stage !== "verify") redirect("/mfa/verify");
  if (satisfied && stage !== "ready") redirect("/dashboard");
  return user;
}
