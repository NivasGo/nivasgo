#!/usr/bin/env node
// Starts a built Next app with its standalone server, the same server.js the Docker images run
// (apps/<app>/Dockerfile), so e2e tests exercise that build and not `next start`.
//   node scripts/start-standalone.mjs <web|admin> <port>
// Run `pnpm --filter @nivasgo/<app> build` first. Like the Dockerfiles, it copies public/ and
// .next/static into the standalone tree, which only serves files from inside itself.
import { spawn } from "node:child_process";
import { cpSync, existsSync, rmSync } from "node:fs";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";

const [app, port] = process.argv.slice(2);
if (!["web", "admin"].includes(app) || !/^\d+$/.test(port ?? "")) {
  console.error("usage: node scripts/start-standalone.mjs <web|admin> <port>");
  process.exit(2);
}
const appDir = join(dirname(fileURLToPath(import.meta.url)), "..", "apps", app);
const tree = join(appDir, ".next", "standalone", "apps", app);
const server = join(tree, "server.js");
if (!existsSync(server)) {
  console.error(`${server} is missing: run \`pnpm --filter @nivasgo/${app} build\` first.`);
  process.exit(1);
}
for (const [from, to] of [
  [join(appDir, ".next", "static"), join(tree, ".next", "static")],
  [join(appDir, "public"), join(tree, "public")],
]) {
  rmSync(to, { recursive: true, force: true });
  if (existsSync(from)) cpSync(from, to, { recursive: true });
}

// "::" accepts IPv6 and IPv4, so http://localhost works whichever address it resolves to.
const child = spawn(process.execPath, [server], {
  cwd: tree,
  env: { ...process.env, PORT: port, HOSTNAME: "::", NODE_ENV: "production" },
  stdio: "inherit",
});
for (const signal of ["SIGINT", "SIGTERM"]) process.on(signal, () => child.kill(signal));
child.on("exit", (code, signal) => process.exit(code ?? (signal ? 1 : 0)));
