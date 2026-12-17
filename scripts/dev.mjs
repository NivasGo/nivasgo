// `pnpm dev`: one command for the whole local stack.
//   1. Docker: Postgres+PostGIS, API (migrates on start), worker, Mailpit, MinIO; waits for health.
//   2. Seeds demo data on first run (no-op afterwards).
//   3. Runs the web (3100) and admin (3101) dev servers through Turborepo.
// Docker services keep running after Ctrl+C; stop them with `pnpm dev:down`.
// The mobile app is separate: `pnpm dev:mobile` (Expo needs an interactive terminal for its QR code).
import { spawn, spawnSync } from "node:child_process";
import { useDemoPassword } from "./demo-password.mjs";

const compose = ["compose", "-f", "infra/docker-compose.yml"];
const env = process.env;
// Demo accounts sign in with email + this password (docs/adr/0036); the seed reads SEED_DEMO_PASSWORD.
const passwordFile = useDemoPassword();
const port = (name, fallback) => env[name] ?? fallback;

function run(cmd, args, label) {
  console.log(`\n▶ ${label}`);
  const r = spawnSync(cmd, args, { stdio: "inherit", shell: process.platform === "win32" });
  if (r.status !== 0) {
    console.error(`\n✖ ${label} failed (exit ${r.status}).`);
    if (cmd === "docker")
      console.error("  Is Docker Desktop running? See docs/runbooks/local-dev-windows.md");
    process.exit(r.status ?? 1);
  }
}

if (
  spawnSync("docker", ["info"], { stdio: "ignore", shell: process.platform === "win32" }).status !==
  0
) {
  console.error("✖ Docker is not reachable. Start Docker Desktop (WSL2 backend) and try again.");
  process.exit(1);
}

run(
  "docker",
  [...compose, "up", "-d", "--build", "--wait", "db", "minio", "mailpit", "api", "worker"],
  "Starting Docker services (first run builds the API image)",
);
run(
  "docker",
  [...compose, "run", "--rm", "seed"],
  "Seeding demo data (skipped if already present)",
);

console.log(`
NivasGo is up:
  Web        http://localhost:3100        (owner console placeholder: /owner)
  Admin      http://localhost:3101
  API        http://localhost:${port("NIVASGO_API_PORT", 8000)}/docs
  Mailpit    http://localhost:${port("NIVASGO_MAIL_UI_PORT", 8125)}
  MinIO      http://localhost:${port("NIVASGO_S3_CONSOLE_PORT", 9101)}   (nivasgo / nivasgo-dev-secret)
  Postgres   localhost:${port("NIVASGO_DB_PORT", 5442)}             (postgres / postgres, db nivasgo)
Demo logins: the emails the seed printed above; password: ${passwordFile}
Mobile: pnpm dev:mobile   ·   Stop Docker services: pnpm dev:down
`);

const turbo = spawn("turbo", ["run", "dev", "--filter=@nivasgo/web", "--filter=@nivasgo/admin"], {
  stdio: "inherit",
  shell: true,
});
turbo.on("exit", (code) => process.exit(code ?? 0));
