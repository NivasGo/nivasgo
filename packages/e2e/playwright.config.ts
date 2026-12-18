import { defineConfig, devices } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "./stack";

// Smoke tests against the local stack (docs/runbooks/local-dev-windows.md section 6).
// Locally: start `pnpm dev` first; the running web/admin servers are reused. For a fresh, locked run of one
// spec use `pnpm e2e:spec <spec>` (scripts/local-test.mjs), which sets CI=true.
// CI: the stack runs in Docker and the built apps are started here with their standalone servers
// (`pnpm start` -> scripts/start-standalone.mjs), the same server.js the Docker images run.
const ci = !!process.env.CI;
const server = (app: "web" | "admin", url: string) => ({
  command: `pnpm --filter @nivasgo/${app} ${ci ? "start" : "dev"}`,
  url: `${url}/login`,
  reuseExistingServer: !ci,
  timeout: 120_000,
  cwd: "../..",
  // The API on the e2e stack skips Turnstile (TURNSTILE_AUTH=false); the apps then show no widget either.
  env: { ...process.env, TURNSTILE_AUTH: "false" } as Record<string, string>,
});

export default defineConfig({
  testDir: "tests",
  globalSetup: "./global-setup.ts",
  // One stack, shared OTP rate limits and outbox: run the flows one after another.
  workers: 1,
  fullyParallel: false,
  retries: ci ? 1 : 0,
  timeout: 60_000,
  expect: { timeout: 15_000 },
  reporter: ci ? [["list"], ["html", { open: "never" }]] : "list",
  use: {
    ...devices["Desktop Chrome"],
    trace: "retain-on-failure",
    screenshot: "only-on-failure",
  },
  webServer: [server("web", WEB_URL), server("admin", ADMIN_URL)],
});
