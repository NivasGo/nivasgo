import { defineConfig, devices } from "@playwright/test";
import { ADMIN_URL, WEB_URL } from "./stack";

// Smoke tests against the local stack (docs/runbooks/local-dev-windows.md section 6).
// Locally: start `pnpm dev` first; the running web/admin servers are reused.
// CI: the stack runs in Docker and the built apps are started here with `next start`.
const ci = !!process.env.CI;
const server = (app: "web" | "admin", url: string) => ({
  command: `pnpm --filter @nivasgo/${app} ${ci ? "start" : "dev"}`,
  url: `${url}/login`,
  reuseExistingServer: !ci,
  timeout: 120_000,
  cwd: "../..",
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
