import { defineConfig, devices } from "@playwright/test";

// Evidence screenshots (docs/PLAYBOOK.md H1) against an already-running stack, by default the
// Railway-shaped local stack from `pnpm local:up`. Not a test suite: it never starts servers and CI
// never runs it. Usage (PowerShell, repo root):
//   $env:SHOT_PREFIX = "local-fresh-after"; pnpm --filter @nivasgo/e2e shots
// Files land in .shots/<prefix>-<screen>-<width>.jpg (git-ignored).
process.env.E2E_WEB_URL ??= "http://localhost:3200";
process.env.E2E_ADMIN_URL ??= "http://127.0.0.1:3201";
process.env.E2E_API_URL ??= "http://localhost:8200";
process.env.E2E_MAILPIT_URL ??= "http://localhost:8225";

export default defineConfig({
  testDir: "shots",
  testMatch: "*.shots.ts",
  workers: 1,
  fullyParallel: false,
  retries: 0,
  timeout: 180_000,
  expect: { timeout: 15_000 },
  reporter: "list",
  use: { ...devices["Desktop Chrome"] },
});
