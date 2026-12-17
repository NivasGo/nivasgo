#!/usr/bin/env node
// Local test runs, one at a time, never silent (CLAUDE.md "Running tests", docs/PLAYBOOK.md 18/19).
//
//   node scripts/local-test.mjs api [pytest args]   API tests in Docker (fresh nivasgo_test database), 15 min
//   node scripts/local-test.mjs e2e <spec>          one Playwright spec on a fresh, re-seeded stack, 10 min
//                                                    (add --no-build to reuse the last web/admin build)
//
// CI runs the full e2e suite; locally run only the specs you changed, one per command.
// - A lock file makes a second run refuse to start while one is running. It is one lock per machine, kept
//   in the git common directory, so runs from different worktrees (which share the Docker stack) never
//   overlap. Add --wait-lock=<minutes> to wait for a running test to finish instead of refusing.
// - Before a run: leftover servers on the test ports are stopped, Mailpit is emptied and the database is
//   reset (API: conftest recreates nivasgo_test; e2e: seed --reset).
// - Every step has a time limit, and a step that prints nothing for 10 minutes is stopped. On a failure or
//   a stop, the last 50 lines are saved next to the full log in .test-runs/ and printed.
import { spawn, spawnSync } from "node:child_process";
import {
  closeSync,
  createWriteStream,
  mkdirSync,
  openSync,
  readFileSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { useDemoPassword } from "./demo-password.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// One lock for every worktree of this repository: they all share the "nivasgo" Docker Compose project.
function commonDir() {
  const r = spawnSync("git", ["rev-parse", "--git-common-dir"], { cwd: ROOT, encoding: "utf8" });
  return r.status === 0 && r.stdout.trim() ? resolve(ROOT, r.stdout.trim()) : ROOT;
}
const LOCK = join(commonDir(), "nivasgo-test-run.lock");
const RUNS = join(ROOT, ".test-runs");
const MIN = 60_000;
const SILENCE_LIMIT = 10 * MIN;
const PORTS = [3100, 3101];
const MAILPIT = process.env.E2E_MAILPIT_URL ?? "http://localhost:8125";
const COMPOSE = ["compose", "-f", "infra/docker-compose.yml"];
const isWindows = process.platform === "win32";

const [kind, ...args] = process.argv.slice(2);
const waitArg = args.find((a) => a.startsWith("--wait-lock="));
const WAIT_LOCK_MIN = waitArg ? Number(waitArg.split("=")[1]) || 0 : 0;
const rest = args.filter((a) => a !== waitArg);
if (!["api", "e2e"].includes(kind) || (kind === "e2e" && !rest.some((a) => a.endsWith(".ts")))) {
  console.error(
    "usage: node scripts/local-test.mjs api [pytest args] | e2e <spec.ts> [--no-build]",
  );
  process.exit(2);
}

// ---- lock ----------------------------------------------------------------------------------------
function alive(pid) {
  try {
    process.kill(pid, 0);
    return true;
  } catch (e) {
    return e.code === "EPERM";
  }
}

function sleepSync(ms) {
  Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, ms);
}

function takeLock() {
  const giveUpAt = Date.now() + WAIT_LOCK_MIN * MIN;
  let lastNote = 0;
  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const fd = openSync(LOCK, "wx");
      writeFileSync(
        fd,
        JSON.stringify({ pid: process.pid, kind, args: rest, started: new Date() }),
      );
      closeSync(fd);
      return;
    } catch (e) {
      if (e.code !== "EEXIST") throw e;
      let held = {};
      try {
        held = JSON.parse(readFileSync(LOCK, "utf8"));
      } catch {
        /* unreadable: treat as stale */
      }
      if (held.pid && alive(held.pid) && Date.now() < giveUpAt) {
        if (Date.now() - lastNote > 2 * MIN) {
          console.log(
            `Waiting for another test run (pid ${held.pid}, ${held.kind}, started ${held.started}); ` +
              `giving up at ${new Date(giveUpAt).toISOString()}.`,
          );
          lastNote = Date.now();
        }
        sleepSync(30_000);
        attempt--; // keep waiting until the run ends or the time limit passes
        continue;
      }
      if (held.pid && alive(held.pid)) {
        console.error(
          `Refusing to start: another test run is in progress (pid ${held.pid}, ${held.kind} ` +
            `${(held.args ?? []).join(" ")}, started ${held.started}). Lock: ${LOCK}`,
        );
        process.exit(3);
      }
      console.log(`Removing a stale lock from pid ${held.pid ?? "?"}.`);
      rmSync(LOCK, { force: true });
    }
  }
  console.error(`Could not take ${LOCK}.`);
  process.exit(3);
}

function releaseLock() {
  try {
    if (JSON.parse(readFileSync(LOCK, "utf8")).pid === process.pid) rmSync(LOCK, { force: true });
  } catch {
    /* already gone */
  }
}

// ---- leftovers -----------------------------------------------------------------------------------
function listeners(port) {
  if (isWindows) {
    const r = spawnSync(
      "powershell",
      [
        "-NoProfile",
        "-Command",
        `Get-NetTCPConnection -LocalPort ${port} -State Listen -ErrorAction SilentlyContinue | ` +
          "Select-Object -ExpandProperty OwningProcess -Unique",
      ],
      { encoding: "utf8" },
    );
    return r.stdout
      .split(/\s+/)
      .filter(Boolean)
      .map(Number)
      .filter((p) => p > 0);
  }
  const r = spawnSync("lsof", ["-t", `-iTCP:${port}`, "-sTCP:LISTEN"], { encoding: "utf8" });
  return (r.stdout ?? "").split(/\s+/).filter(Boolean).map(Number);
}

function killTree(pid) {
  if (isWindows) spawnSync("taskkill", ["/pid", String(pid), "/T", "/F"], { stdio: "ignore" });
  else {
    try {
      process.kill(-pid, "SIGKILL");
    } catch {
      try {
        process.kill(pid, "SIGKILL");
      } catch {
        /* gone */
      }
    }
  }
}

function freePorts(when) {
  for (const port of PORTS) {
    for (const pid of listeners(port)) {
      console.log(`${when}: stopping pid ${pid}, still listening on port ${port}.`);
      killTree(pid);
    }
  }
  const left = PORTS.filter((p) => listeners(p).length);
  if (left.length)
    throw new Error(`ports still in use after stopping leftovers: ${left.join(", ")}`);
}

async function emptyMailpit() {
  try {
    const r = await fetch(`${MAILPIT}/api/v1/messages`, { method: "DELETE" });
    console.log(`Mailpit emptied (${r.status}).`);
  } catch (e) {
    throw new Error(`Mailpit at ${MAILPIT} did not answer (${e.cause?.code ?? e.message})`);
  }
}

// ---- supervised steps ----------------------------------------------------------------------------
mkdirSync(RUNS, { recursive: true });
const stamp = new Date().toISOString().replace(/[:.]/g, "-");
const logPath = join(RUNS, `${stamp}-${kind}.log`);
const log = createWriteStream(logPath);
const tail = [];
let current = null;

function remember(chunk) {
  process.stdout.write(chunk);
  log.write(chunk);
  for (const line of chunk.toString().split(/\r?\n/)) if (line) tail.push(line);
  if (tail.length > 50) tail.splice(0, tail.length - 50);
}

function step(name, cmd, args, { limit, env = {} }) {
  remember(`\n== ${name} (limit ${limit / MIN} min)\n`);
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, {
      cwd: ROOT,
      env: { ...process.env, MSYS_NO_PATHCONV: "1", ...env },
      shell: isWindows && cmd === "pnpm",
      detached: !isWindows,
    });
    current = child;
    let last = Date.now();
    let stopped = null;
    const onData = (d) => {
      last = Date.now();
      remember(d);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const started = Date.now();
    const watch = setInterval(() => {
      if (Date.now() - started > limit) stopped = `passed its ${limit / MIN}-minute limit`;
      else if (Date.now() - last > SILENCE_LIMIT) stopped = "printed nothing for 10 minutes";
      if (stopped) {
        clearInterval(watch);
        remember(`\n!! ${name} ${stopped}: stopping it.\n`);
        killTree(child.pid);
      }
    }, 15_000);
    child.on("error", (e) => {
      clearInterval(watch);
      reject(new Error(`${name}: ${e.message}`));
    });
    child.on("close", (code) => {
      clearInterval(watch);
      current = null;
      if (stopped) reject(new Error(`${name} ${stopped}`));
      else if (code !== 0) reject(new Error(`${name} exited with ${code}`));
      else resolve();
    });
  });
}

const docker = (name, args, limit) => step(name, "docker", [...COMPOSE, ...args], { limit });
// Run pnpm the way this script was started (`pnpm e2e:spec ...` sets npm_execpath), else from PATH.
const execpath = process.env.npm_execpath ?? "";
const pnpm = (name, args, limit, env) =>
  /pnpm/.test(execpath) && /\.c?js$/.test(execpath)
    ? step(name, process.execPath, [execpath, ...args], { limit, env })
    : step(name, "pnpm", args, { limit, env });

async function api() {
  await docker(
    "Start Postgres, MinIO, Mailpit",
    ["up", "-d", "--wait", "db", "minio", "mailpit"],
    10 * MIN,
  );
  await emptyMailpit();
  // conftest drops and recreates nivasgo_test, so every run starts from an empty database.
  const pytest = [
    "run",
    "--rm",
    "api-test",
    // The image's venv is on PATH (apps/api/Dockerfile runtime stage has no uv).
    "pytest",
    "-q",
    "-o",
    "addopts=",
    "-rf",
    ...rest,
  ];
  await docker("API tests", pytest, 15 * MIN);
}

async function e2e() {
  useDemoPassword(); // the seed, scripts/bootstrap and Playwright read SEED_DEMO_PASSWORD (docs/adr/0036)
  const build = !rest.includes("--no-build");
  const specs = rest.filter((a) => a !== "--no-build");
  await docker(
    "Start the stack",
    ["up", "-d", "--build", "--wait", "db", "minio", "mailpit", "api", "worker"],
    10 * MIN,
  );
  await docker(
    "Reset and seed the database",
    ["run", "--rm", "seed", "python", "-m", "scripts.seed", "--reset"],
    5 * MIN,
  );
  await emptyMailpit();
  if (build) {
    await pnpm(
      "Build web and admin",
      ["--filter", "@nivasgo/web", "--filter", "@nivasgo/admin", "build"],
      10 * MIN,
    );
  }
  // CI=true: Playwright starts the standalone servers (as in CI and the Docker images). No retries here.
  await pnpm(
    "Playwright",
    ["--filter", "@nivasgo/e2e", "exec", "playwright", "test", ...specs, "--retries=0"],
    10 * MIN,
    {
      CI: "true",
    },
  );
}

function finish(code, error) {
  freePortsQuietly();
  if (error) {
    const tailPath = logPath.replace(/\.log$/, ".tail.txt");
    writeFileSync(tailPath, tail.join("\n") + "\n");
    console.error(`\nFAILED: ${error.message}\nLast 50 lines: ${tailPath}\nFull log: ${logPath}`);
  } else console.log(`\nPASSED. Full log: ${logPath}`);
  log.end();
  releaseLock();
  process.exit(code);
}

function freePortsQuietly() {
  try {
    freePorts("After the run");
  } catch (e) {
    console.error(e.message);
  }
}

for (const signal of ["SIGINT", "SIGTERM"]) {
  process.on(signal, () => {
    if (current) killTree(current.pid);
    finish(130, new Error(`stopped by ${signal}`));
  });
}

takeLock();
try {
  freePorts("Before the run");
  await (kind === "api" ? api() : e2e());
  finish(0);
} catch (e) {
  finish(1, e);
}
