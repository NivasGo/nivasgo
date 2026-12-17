// The password of the local demo accounts (seed, scripts/bootstrap, e2e), docs/adr/0036.
//
// Local stacks only. It lives in `.local/demo-password.txt` of the main checkout (git-ignored, shared by every
// worktree), is generated on first use as Ng-<hex>-Test (the shape scripts/phone.mjs can type), and is handed to
// Docker and Playwright through the SEED_DEMO_PASSWORD environment variable, never on a command line. Nothing here
// prints it. CI generates its own per run (.github/workflows/ci.yml); production refuses the variable.
import { spawnSync } from "node:child_process";
import { randomBytes } from "node:crypto";
import { existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");

/** The main checkout (worktrees share its .local folder). */
function mainCheckout() {
  const r = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: ROOT, encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? dirname(resolve(ROOT, r.stdout.trim())) : ROOT;
}

/** Sets process.env.SEED_DEMO_PASSWORD (kept if already set, e.g. in CI) and returns the file it came from. */
export function useDemoPassword() {
  if (process.env.SEED_DEMO_PASSWORD) return "SEED_DEMO_PASSWORD";
  const file = join(mainCheckout(), ".local", "demo-password.txt");
  if (!existsSync(file)) {
    mkdirSync(dirname(file), { recursive: true });
    writeFileSync(file, `Ng-${randomBytes(8).toString("hex")}-Test\n`, { mode: 0o600 });
  }
  const password = readFileSync(file, "utf8").trim();
  if (!/^Ng-[0-9a-f]{16}-Test$/.test(password))
    throw new Error(`${file} is not a demo password (Ng-<hex>-Test)`);
  process.env.SEED_DEMO_PASSWORD = password;
  return file;
}
