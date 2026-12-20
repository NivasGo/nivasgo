#!/usr/bin/env node
// NivasGo's self-hosted GitHub Actions runner on this PC (infra/ci-runner; docs/runbooks/ci-runner.md).
//
//   pnpm runner:up       build the image and start it (registers once; the token is fetched with gh, never printed)
//   pnpm runner:status   is it running, drive free space, runner size (Docker volumes + host folder)
//   pnpm runner:down     stop it (registration and caches stay)
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, readdirSync, statSync } from "node:fs";
import { homedir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const COMPOSE = ["compose", "-f", join(ROOT, "infra/ci-runner/compose.yml")];
const HOST_DIR = process.env.RUNNER_HOST_DIR ?? join(homedir(), "nivasgo-runner");
if (HOST_DIR.replaceAll("\\", "/").startsWith("C:/c/")) throw new Error(`bad path ${HOST_DIR}`);

const docker = (args, opts = {}) => execFileSync("docker", args, { encoding: "utf8", ...opts });

function folderBytes(dir) {
  if (!existsSync(dir)) return 0;
  let total = 0;
  for (const e of readdirSync(dir, { withFileTypes: true })) {
    const p = join(dir, e.name);
    total += e.isDirectory() ? folderBytes(p) : statSync(p).size;
  }
  return total;
}

function up() {
  const env = { ...process.env, RUNNER_HOST_DIR: HOST_DIR };
  if (!existsSync(join(HOST_DIR, "state", ".runner"))) {
    env.RUNNER_TOKEN = execFileSync(
      "gh",
      [
        "api",
        "-X",
        "POST",
        "repos/NivasGo/nivasgo/actions/runners/registration-token",
        "-q",
        ".token",
      ],
      { encoding: "utf8" },
    ).trim();
  }
  const r = spawnSync("docker", [...COMPOSE, "up", "-d", "--build"], { env, stdio: "inherit" });
  if (r.status !== 0) process.exit(r.status ?? 1);
  console.log("ci-runner: started; `pnpm runner:status` shows its size");
}

function status() {
  spawnSync("docker", [...COMPOSE, "ps", "--format", "table {{.Service}}\t{{.Status}}"], {
    stdio: "inherit",
  });
  const used = docker([
    ...COMPOSE,
    "exec",
    "-T",
    "runner",
    "bash",
    "-c",
    ". /usr/local/lib/ci-runner/common.sh; echo $(runner_used_gb) $(drive_free_gb)",
  ])
    .trim()
    .split(" ");
  const host = (folderBytes(HOST_DIR) / 1e9).toFixed(2);
  console.log(
    `runner: ${used[0]} GB in Docker volumes + ${host} GB in ${HOST_DIR} (cap 25 GB); drive free: ${used[1]} GB`,
  );
}

const cmd = process.argv[2];
if (cmd === "up") up();
else if (cmd === "status") status();
else if (cmd === "down") spawnSync("docker", [...COMPOSE, "down"], { stdio: "inherit" });
else {
  console.error("usage: node scripts/ci-runner.mjs up|status|down");
  process.exit(1);
}
