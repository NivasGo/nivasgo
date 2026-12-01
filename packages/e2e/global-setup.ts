import { API_URL, compose, randomPhone } from "./stack";

/**
 * 1. The API must be up (`pnpm dev` locally; docker compose in CI).
 * 2. Clear OTP rate-limit counters in the LOCAL database so the seeded owner can log in on every
 *    run (3 codes per 15 min per phone otherwise).
 * 3. Create a fresh platform admin through the normal onboarding script (audit-logged), so every
 *    run goes through TOTP enrolment. Its phone is passed to the tests in E2E_ADMIN_PHONE.
 */
export default async function globalSetup(): Promise<void> {
  const health = await fetch(`${API_URL}/v1/health`).catch(() => null);
  if (!health?.ok) throw new Error(`API not reachable at ${API_URL}. Start the stack: pnpm dev`);

  const host = new URL(API_URL).hostname;
  if (host !== "localhost" && host !== "127.0.0.1") {
    throw new Error(
      "e2e resets rate limits and creates users: run it against the local stack only",
    );
  }

  compose("db", "psql", "-U", "postgres", "-d", "nivasgo", "-qc", "DELETE FROM rate_limit_events");

  const adminPhone = randomPhone();
  compose(
    "api",
    "python",
    "-m",
    "scripts.bootstrap",
    "--admin",
    "--owner",
    "E2E Admin",
    "--phone",
    adminPhone,
    "--language",
    "en",
  );
  process.env.E2E_ADMIN_PHONE = adminPhone;
}
