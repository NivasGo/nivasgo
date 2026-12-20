// `pnpm install` runs this (root "prepare"): use the repo's .githooks (pre-commit image check). Quiet no-op outside git.
import { execFileSync } from "node:child_process";

try {
  execFileSync("git", ["config", "core.hooksPath", ".githooks"], { stdio: "ignore" });
} catch {
  // not a git checkout (e.g. a Docker build context)
}
