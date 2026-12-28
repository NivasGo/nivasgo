#!/usr/bin/env node
// NivasGo on this laptop, shaped like Railway (infra/docker-compose.railway.yml; docs/runbooks/local-verify.md).
//
//   pnpm local:up            build, migrate, seed demo data, wait for every service (10 min limit), print a summary
//   pnpm local:up --phone    the same, with photo URLs on this PC's LAN address so a phone on the Wi-Fi loads them
//   pnpm local:down          stop it (data kept), prune Docker's build cache, show Docker's disk use
//   pnpm local:down --wipe   also delete its database and files
//
// Rules (docs/PLAYBOOK.md 6, 18): every wait has a limit and says what it saw when it gives up; if a service
// won't come up it stops, prints that service's last 50 log lines and says so in one line. No silent retries.
// Demo logins (emails) are written to .local/nivasgo-logins.txt (git-ignored), never into the repo. Their password is
// in the main checkout's .local/demo-password.txt (scripts/demo-password.mjs) and is never printed.
import { spawn, spawnSync } from "node:child_process";
import { mkdirSync, writeFileSync } from "node:fs";
import { networkInterfaces } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath } from "node:url";
import { useDemoPassword } from "./demo-password.mjs";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
const COMPOSE = ["compose", "-f", "infra/docker-compose.railway.yml"];
const MIN = 60_000;
const BUILD_LIMIT = 30 * MIN; // building the images (a first build downloads base images and packages)
const LIMIT = 10 * MIN; // after the build: start, migrate, seed, wait for every service
const SILENCE = 3 * MIN; // a build or start step that prints nothing for this long is stuck
const port = (name, fallback) => Number(process.env[name] ?? fallback);
const PORTS = {
  web: port("NIVASGO_LOCAL_WEB_PORT", 3200),
  admin: port("NIVASGO_LOCAL_ADMIN_PORT", 3201),
  api: port("NIVASGO_LOCAL_API_PORT", 8200),
  mail: port("NIVASGO_LOCAL_MAIL_UI_PORT", 8225),
  s3: port("NIVASGO_LOCAL_S3_PORT", 9200),
  s3console: port("NIVASGO_LOCAL_S3_CONSOLE_PORT", 9201),
};
// Demo people from apps/api/scripts/seed.py (fictional numbers). They log in with demo<number>@example.com.
const LOGINS = [
  ["Tenant", "+919000019997", "web or the app, tenant mode"],
  ["Owner", "+919000010001", "web /owner and the app: Sri Sai Hostels (Ramesh K.)"],
  ["Owner 2", "+919000010002", "web /owner: Green Nest Living"],
  ["Warden", "+919000019998", "web /owner as warden of Sri Sai Hostels"],
  ["Warden 2", "+919000019991", "web /owner as warden of Scholar Residences (plan limit reached)"],
  ["Staff", "+919000019992", "web /owner and the app as staff (Ramu, cleaner at Ashoka Men's PG)"],
  ["Platform admin", "+919000019999", "admin console"],
  ["Platform admin 2", "+919000019995", "admin console: the second approval for police requests"],
  ["Support", "+919000019994", "admin console as support"],
  ["Finance", "+919000019993", "admin console as finance"],
  ["Police officer", "+919000019996", "admin console, authority portal"],
];

const t0 = Date.now();
let started = Date.now(); // reset after the build: the 10-minute limit is for coming up
const elapsed = () => `${Math.round((Date.now() - t0) / 1000)}s`;
const left = () => LIMIT - (Date.now() - started);

/**
 * The host in photo and upload URLs (MEDIA_PUBLIC_BASE_URL, S3_PUBLIC_ENDPOINT_URL). localhost by default, so
 * photos keep working when the PC's IP changes. A phone needs the LAN address: only with --phone (detected)
 * or NIVASGO_LOCAL_PUBLIC_HOST=<ip> (explicit). The Android emulator works with localhost through
 * `adb reverse tcp:8200 tcp:8200` and `adb reverse tcp:9200 tcp:9200`.
 */
function publicHost(phone) {
  const explicit = process.env.NIVASGO_LOCAL_PUBLIC_HOST?.trim();
  if (explicit) return { host: explicit, why: "NIVASGO_LOCAL_PUBLIC_HOST" };
  if (!phone) return { host: "localhost", why: "default" };
  const lan = lanAddress();
  if (!lan) {
    console.error(
      "[local:up] --phone: no Wi-Fi/LAN IPv4 address found; set NIVASGO_LOCAL_PUBLIC_HOST=<ip>.",
    );
    process.exit(2);
  }
  return { host: lan, why: "--phone" };
}

function lanAddress() {
  const candidates = Object.entries(networkInterfaces())
    .flatMap(([name, addrs]) => (addrs ?? []).map((a) => ({ name, ...a })))
    .filter(
      (a) =>
        a.family === "IPv4" &&
        !a.internal &&
        /^(10\.|192\.168\.|172\.(1[6-9]|2\d|3[01])\.)/.test(a.address),
    )
    .filter((a) => !/vEthernet|WSL|Docker|VirtualBox|VMware|Hyper-V/i.test(a.name));
  const wifi = candidates.find((a) => /wi-?fi|wlan|wireless/i.test(a.name));
  return (wifi ?? candidates[0])?.address ?? null;
}

class StepError extends Error {
  constructor(message, service) {
    super(message);
    this.service = service;
  }
}

/** Run a command with a time limit and a silence limit; resolves with its output. */
function run(name, cmd, args, { limit = left(), quiet = false, env = {}, silence = SILENCE } = {}) {
  return new Promise((resolve, reject) => {
    const child = spawn(cmd, args, { cwd: ROOT, env: { ...process.env, ...env } });
    let out = "";
    let last = Date.now();
    let stopped = null;
    const onData = (d) => {
      last = Date.now();
      out += d;
      if (!quiet) process.stdout.write(d);
    };
    child.stdout.on("data", onData);
    child.stderr.on("data", onData);
    const t0 = Date.now();
    const watch = setInterval(() => {
      if (Date.now() - t0 > limit) stopped = `passed its time limit (${Math.round(limit / 1000)}s)`;
      else if (Date.now() - last > silence)
        stopped = `printed nothing for ${Math.round(silence / MIN)} minutes`;
      if (stopped) {
        clearInterval(watch);
        child.kill();
      }
    }, 5_000);
    child.on("error", (e) => {
      clearInterval(watch);
      reject(new StepError(`${name}: ${e.message}`));
    });
    child.on("close", (code) => {
      clearInterval(watch);
      if (stopped) reject(new StepError(`${name} ${stopped}`));
      else if (code !== 0) reject(new StepError(`${name} failed (exit ${code})`, out));
      else resolve(out);
    });
  });
}

const docker = (name, args, opts) => run(name, "docker", [...COMPOSE, ...args], opts);

function lastLogs(service) {
  const r = spawnSync("docker", [...COMPOSE, "logs", "--no-color", "--tail", "50", service], {
    cwd: ROOT,
    encoding: "utf8",
    timeout: 30_000,
  });
  return (r.stdout || "") + (r.stderr || "");
}

/** Which service is not running/healthy, from `docker compose ps`. */
function unhealthyService() {
  const r = spawnSync(
    "docker",
    [...COMPOSE, "ps", "-a", "--format", "{{.Service}}\t{{.State}}\t{{.Health}}\t{{.ExitCode}}"],
    {
      cwd: ROOT,
      encoding: "utf8",
      timeout: 30_000,
    },
  );
  for (const line of (r.stdout || "").trim().split("\n").filter(Boolean)) {
    const [service, state, health, exit] = line.split("\t");
    if (service === "migrate" && state === "exited" && exit === "0") continue;
    if (state !== "running" || (health && health !== "healthy")) return service;
  }
  return null;
}

async function waitFor(label, url, okStatus = (s) => s < 500) {
  let seen = "no answer";
  while (left() > 0) {
    try {
      const r = await fetch(url, {
        redirect: "manual",
        signal: AbortSignal.timeout(5_000),
        // CI's ci-railway job turns the Cloudflare origin check on; answer it the way Cloudflare would.
        headers: process.env.ORIGIN_SHARED_SECRET
          ? { "X-Origin-Auth": process.env.ORIGIN_SHARED_SECRET }
          : {},
      });
      if (okStatus(r.status)) return;
      seen = `HTTP ${r.status}`;
    } catch (e) {
      seen = e.cause?.code ?? e.name;
    }
    await new Promise((res) => setTimeout(res, 2_000));
  }
  throw new StepError(`${label} (${url}) not ready within 10 minutes; last seen: ${seen}`);
}

function diskUse() {
  const r = spawnSync(
    "docker",
    ["system", "df", "--format", "{{.Type}}\t{{.Size}}\t{{.Reclaimable}}"],
    {
      encoding: "utf8",
      timeout: 60_000,
    },
  );
  return (r.stdout || "")
    .trim()
    .split("\n")
    .filter(Boolean)
    .map((l) => l.split("\t"))
    .map(
      ([type, size, reclaim]) =>
        `${type.toLowerCase()} ${size} (${reclaim.split(" ")[0]} reclaimable)`,
    )
    .join(", ");
}

async function up(phoneMode) {
  const demoPasswordFile = useDemoPassword(); // SEED_DEMO_PASSWORD for the seed (process.env reaches Docker)
  const { host, why } = publicHost(phoneMode);
  const lan = host === "localhost" ? null : host;
  const env = { LOCAL_PUBLIC_HOST: host };
  console.log(
    `[local:up] building images (limit 30 min), then starting the stack (limit 10 min)...`,
  );
  try {
    await docker("build", ["build"], { env, limit: BUILD_LIMIT });
    started = Date.now();
    await docker(
      "start",
      [
        "up",
        "-d",
        "--wait",
        "--wait-timeout",
        String(Math.max(30, Math.floor(left() / 1000))),
        "api",
        "worker",
        "web",
        "admin",
        "mailpit",
        "minio",
      ],
      { env },
    );
    // The seed prints only when it is done, and pushing every demo photo through the photo pipeline takes longer
    // than SILENCE on a slower machine (an Intel Mac's Colima VM): only its time limit applies.
    const seed = await docker("seed demo data", ["run", "--rm", "seed"], {
      env,
      quiet: true,
      silence: left(),
    });
    process.stdout.write(
      seed
        .split("\n")
        .filter((l) => l.startsWith("seed:"))
        .join("\n") + "\n",
    );
    await waitFor("API", `http://localhost:${PORTS.api}/v1/health`, (s) => s === 200);
    await waitFor("web", `http://localhost:${PORTS.web}/login`, (s) => s === 200);
    await waitFor("admin", `http://localhost:${PORTS.admin}/login`, (s) => s === 200);
    await waitFor("Mailpit", `http://localhost:${PORTS.mail}/`);
    await waitFor("MinIO", `http://localhost:${PORTS.s3}/minio/health/live`, (s) => s === 200);
  } catch (e) {
    const service = unhealthyService();
    if (service) {
      console.error(`\n--- last 50 log lines: ${service} ---\n${lastLogs(service)}`);
    } else if (e.service) {
      console.error(
        `\n--- last 50 lines of output ---\n${e.service.split("\n").slice(-50).join("\n")}`,
      );
    }
    console.error(
      `\n[local:up] STOPPED after ${elapsed()}: ${e.message}${service ? ` (service: ${service})` : ""}.`,
    );
    process.exit(1);
  }

  mkdirSync(join(ROOT, ".local"), { recursive: true });
  const loginsPath = join(ROOT, ".local", "nivasgo-logins.txt");
  writeFileSync(
    loginsPath,
    [
      "NivasGo local stack: demo logins (fictional numbers; local only, never commit this file).",
      `Log in with the email below and the password in ${demoPasswordFile} (docs/adr/0036).`,
      `Emails (verify and reset links): open Mailpit http://localhost:${PORTS.mail}.`,
      process.env.NIVASGO_LOCAL_TOTP_REQUIRED === "true"
        ? "Admin console roles also need an authenticator app (TOTP): it asks you to add one on first login."
        : "Authenticator is OFF (QA): admin console roles log in with email + password alone.",
      "",
      ...LOGINS.map(
        ([who, phone, where]) =>
          `${who.padEnd(17)} ${phone === "+919000019996" ? "inspector@demo-police.example.gov.in" : `demo${phone.slice(3)}@example.com`}   ${where}`,
      ),
      "",
    ].join("\n"),
  );

  const phone = lan ? `http://${lan}` : null;
  const lines = [
    `NivasGo local stack (Railway-shaped) is up in ${elapsed()}.`,
    `  Web       http://localhost:${PORTS.web}${phone ? `     (phone on the same Wi-Fi: ${phone}:${PORTS.web})` : ""}`,
    `  Owner     http://localhost:${PORTS.web}/owner`,
    `  Admin     http://localhost:${PORTS.admin}     (platform admin, support, finance, police)`,
    `  API       http://localhost:${PORTS.api}/docs${phone ? `   (Expo Go: EXPO_PUBLIC_API_URL=${phone}:${PORTS.api})` : ""}`,
    `  Mailpit   http://localhost:${PORTS.mail}     (all OTP codes: email, and SMS/WhatsApp mirrored)`,
    `  MinIO     http://localhost:${PORTS.s3console}     (nivasgo / nivasgo-dev-secret)`,
    lan
      ? `  Photos    http://${host}:${PORTS.s3}/nivasgo-media/… (${why}; if this PC's IP changes, run local:up again)`
      : `  Photos    http://localhost:${PORTS.s3}/nivasgo-media/… (for a phone on the Wi-Fi: pnpm local:up --phone)`,
    `Logins: ${loginsPath} (outside git).`,
    `  Tenant +919000019997 · Owner +919000010001 · Warden +919000019998 · Police +919000019996`,
    `  Admins +919000019999, +919000019995 · Support +919000019994 · Finance +919000019993`,
    process.env.NIVASGO_LOCAL_TOTP_REQUIRED === "true"
      ? `Admin-console roles add an authenticator app on first login. Payments use the simulated gateway.`
      : `Authenticator off (QA): admin roles need only email + password. Payments use the simulated gateway.`,
    `Checklist: docs/runbooks/local-verify.md`,
    `Docker disk: ${diskUse()}`,
    `Stop: pnpm local:down (keeps data; --wipe deletes it).`,
  ];
  console.log("\n" + lines.join("\n"));
}

async function down(wipe) {
  try {
    await docker(
      "stop",
      ["--profile", "tools", "down", "--remove-orphans", ...(wipe ? ["--volumes"] : [])],
      { limit: 5 * MIN },
    );
    // Rule 6: build cache grows without bound; images and named volumes of other projects are untouched.
    const pruned = await run("prune build cache", "docker", ["builder", "prune", "--force"], {
      limit: 5 * MIN,
      quiet: true,
    });
    const reclaimed = pruned.match(/Total(?: reclaimed space)?:\s*(\S+)/i)?.[1] ?? "0B";
    console.log(
      `[local:down] stopped${wipe ? " and wiped data" : " (data kept)"}; build cache pruned: ${reclaimed}.`,
    );
    console.log(`Docker disk: ${diskUse()}`);
  } catch (e) {
    console.error(`[local:down] STOPPED: ${e.message}`);
    process.exit(1);
  }
}

const [cmd, ...flags] = process.argv.slice(2);
if (cmd === "up") await up(flags.includes("--phone"));
else if (cmd === "down") await down(flags.includes("--wipe"));
else {
  console.error("usage: node scripts/local-stack.mjs up [--phone] | down [--wipe]");
  process.exit(2);
}
