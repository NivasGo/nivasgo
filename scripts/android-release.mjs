#!/usr/bin/env node
// Builds the Android app for Google Play, locally (no Expo account, no EAS): `expo prebuild --clean` + Gradle.
// Approach copied from SaaradhiGo's tool/build_release.sh: one script with targets, signing from an untracked
// properties file, nothing secret ever printed.
//
//   node scripts/android-release.mjs play-aab [--api=qa|prod]      signed .aab to upload to Google Play
//   node scripts/android-release.mjs qa-apk   [--api=qa|prod]      signed .apk to install on a phone
//   options: --api=qa|prod|local|<https://host/api>   the one setting for the API address (default qa)
//            --arch=arm64-v8a,x86_64                  CPU types to build (default: aab all three, apk arm64+x86_64)
//            --out=<dir>                              where the file is copied (default <main checkout>/.local/release)
//            --no-prebuild                            reuse the android/ folder of the last run
//            --google-services=<path>                 Firebase's google-services.json (push notifications); default
//                                                     <main checkout>/.local/google-services.json if it exists.
//                                                     Never committed; without it the app builds with push off.
//            --self-test                              check the pure parts and exit
//
// --api sets EXPO_PUBLIC_API_URL and EXPO_PUBLIC_WEB_URL (what the app reads; app links are declared for the web
// host): qa = https://qa.nivasgo.com (+ /api), prod = https://nivasgo.com (+ /api; the API lives on the same
// origin, deploy/Caddyfile), local = the emulator's host (http://10.0.2.2:8200 and :3200; plain HTTP is allowed in
// that build only, never in qa/prod).
//
// Signing: the upload key's properties file (storeFile, keyAlias, storePassword, keyPassword) is read from
// <main checkout>/.local/android-signing.properties (git-ignored). It is passed to Gradle as environment
// variables of that one process (apps/mobile/plugins/android-release.js reads them), never on a command line,
// and every line this script prints goes through `redact`. The upload key is not the Play App Signing key: Google
// keeps that one.
//
// Windows: React Native's native build paths pass 260 characters from a pnpm checkout, so on Windows the whole
// build runs in a Linux Docker container (scripts/android-release.Dockerfile; needs Docker Desktop). The sources
// are staged in C:\ngb\r (delete C:\ngb\ afterwards). See docs/runbooks/android-release.md.
import { spawn, spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  copyFileSync,
  cpSync,
  existsSync,
  mkdirSync,
  readFileSync,
  readdirSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = resolve(dirname(fileURLToPath(import.meta.url)), "..");
const STAGE = process.env.NIVASGO_STAGE_DIR ?? "C:\\ngb\\r";

export const API_PRESETS = {
  qa: { api: "https://qa.nivasgo.com/api", web: "https://qa.nivasgo.com" },
  prod: { api: "https://nivasgo.com/api", web: "https://nivasgo.com" },
  local: { api: "http://10.0.2.2:8200", web: "http://10.0.2.2:3200" },
};

/** `--api` value -> { api, web, cleartext }; a custom https address ends in /api (the web host is its origin). */
export function resolveApi(value = "qa") {
  const preset = API_PRESETS[value];
  if (preset) return { ...preset, cleartext: value === "local" };
  const m = /^https:\/\/([a-z0-9.-]+)(\/api)?\/?$/i.exec(value);
  if (!m) throw new Error(`--api must be qa, prod, local or an https address (got "${value}")`);
  return { api: `https://${m[1]}/api`, web: `https://${m[1]}`, cleartext: false };
}

/** Reads a Java .properties text into an object (# comments, key=value or key: value). */
export function parseProperties(text) {
  const out = {};
  for (const raw of text.split(/\r?\n/)) {
    const line = raw.trim();
    if (!line || line.startsWith("#") || line.startsWith("!")) continue;
    const m = /^([^=:\s]+)\s*[=:]\s*(.*)$/.exec(line);
    if (m) out[m[1]] = m[2];
  }
  return out;
}

/** Replaces every secret value (4+ characters) in a line with ***. */
export function redact(line, secrets) {
  let s = String(line);
  for (const v of secrets) if (v && v.length >= 4) s = s.split(v).join("***");
  return s;
}

/** Clean, human file names (Srini sees and uploads them); the commit and checksums go in the .txt sidecar. */
export function outputName(target, version, versionCode) {
  return `NivasGo-${version}-v${versionCode}.${target === "play-aab" ? "aab" : "apk"}`;
}

function selfTest() {
  const assert = (c, m) => {
    if (!c) throw new Error(`self-test failed: ${m}`);
  };
  assert(resolveApi("qa").api === "https://qa.nivasgo.com/api", "qa api");
  assert(resolveApi("prod").web === "https://nivasgo.com", "prod web");
  assert(
    resolveApi("local").cleartext === true && !resolveApi("qa").cleartext,
    "cleartext only local",
  );
  assert(resolveApi("https://x.example.com").api === "https://x.example.com/api", "custom host");
  let threw = false;
  try {
    resolveApi("http://evil.example");
  } catch {
    threw = true;
  }
  assert(threw, "plain http refused for custom hosts");
  const p = parseProperties(
    "# c\nstoreFile=C:\\k\\up.jks\nkeyAlias = up\nstorePassword: s3cretpw\n",
  );
  assert(
    p.storeFile === "C:\\k\\up.jks" && p.keyAlias === "up" && p.storePassword === "s3cretpw",
    "properties",
  );
  assert(redact("pw is s3cretpw ok", ["s3cretpw", "ab"]) === "pw is *** ok", "redact");
  assert(outputName("play-aab", "1.0.0", 1) === "NivasGo-1.0.0-v1.aab", "aab name");
  assert(outputName("qa-apk", "1.0.0", 1) === "NivasGo-1.0.0-v1.apk", "apk name");
  const files = [
    "NivasGo-1.0.0-v2.aab",
    "NivasGo-1.0.0-v2.txt",
    "NivasGo-1.0.0-v10.apk",
    "NivasGo-1.1.0-v9.aab",
    "NivasGo-1.0.0-v3.apk",
    "notes.md",
  ];
  assert(
    buildsToDelete(files, 3).join() === "NivasGo-1.0.0-v2.aab,NivasGo-1.0.0-v2.txt",
    "keep the last 3 builds",
  );
  console.log("android-release self-test ok");
}

function parseArgs(argv) {
  const args = { target: null, flags: {} };
  for (const a of argv) {
    const m = /^--([^=]+)(?:=(.*))?$/.exec(a);
    if (m) args.flags[m[1]] = m[2] ?? true;
    else if (!args.target) args.target = a;
  }
  return args;
}

/** The main checkout (this may be a worktree): where .local/ lives. */
function mainCheckout() {
  const r = spawnSync("git", ["rev-parse", "--path-format=absolute", "--git-common-dir"], {
    cwd: ROOT,
    encoding: "utf8",
  });
  return r.status === 0 ? dirname(r.stdout.trim()) : ROOT;
}

function run(cmd, args, opts, secrets) {
  return new Promise((done, fail) => {
    // .bat and .cmd files (gradlew.bat, pnpm) run through cmd.exe on Windows, without the shell option.
    const win = process.platform === "win32";
    const p = spawn(win ? "cmd.exe" : cmd, win ? ["/c", cmd, ...args] : args, {
      ...opts,
      stdio: ["ignore", "pipe", "pipe"],
    });
    const pipe = (stream, to) => {
      let buf = "";
      stream.on("data", (d) => {
        buf += d;
        const lines = buf.split(/\r?\n/);
        buf = lines.pop() ?? "";
        for (const l of lines) to.write(`${redact(l, secrets)}\n`);
      });
    };
    pipe(p.stdout, process.stdout);
    pipe(p.stderr, process.stderr);
    p.on("error", fail);
    p.on("close", (code) =>
      code === 0 ? done() : fail(new Error(`${cmd} ${args[0] ?? ""} exited with ${code}`)),
    );
  });
}

/**
 * Windows: native build paths from a pnpm checkout pass 260 characters (and the OS limit is off), so the whole build
 * runs in a Linux container (scripts/android-release.Dockerfile). The repository (tracked and new files, not
 * ignored ones) and the keystore are copied in; the secrets reach the container only as environment variables
 * taken from this process (never on a command line). Returns the folder the built file was copied to.
 */
async function buildInDocker({ env, secrets, task, archs, sign, outFile, googleServices }) {
  const image = "nivasgo-android-build";
  await run(
    "docker",
    [
      "build",
      "-q",
      "-t",
      image,
      "-f",
      join(ROOT, "scripts/android-release.Dockerfile"),
      join(ROOT, "scripts"),
    ],
    { cwd: ROOT, env: process.env },
    secrets,
  );
  const list = spawnSync("git", ["ls-files", "-z", "--cached", "--others", "--exclude-standard"], {
    cwd: ROOT,
    encoding: "utf8",
    maxBuffer: 1 << 28,
  });
  if (list.status !== 0) throw new Error("git ls-files failed");
  const skip = /^(docs|store)\/|^packages\/e2e\//;
  mkdirSync(STAGE, { recursive: true });
  rmSync(join(STAGE, "src"), { recursive: true, force: true });
  let n = 0;
  for (const f of list.stdout.split("\0")) {
    if (!f || skip.test(f) || !existsSync(join(ROOT, f))) continue;
    const to = join(STAGE, "src", f);
    mkdirSync(dirname(to), { recursive: true });
    cpSync(join(ROOT, f), to);
    n++;
  }
  console.log(`android-release: copied ${n} files to ${STAGE}\\src`);
  rmSync(join(STAGE, "built"), { recursive: true, force: true });
  rmSync(join(STAGE, "built"), { force: true });
  mkdirSync(join(STAGE, "built"), { recursive: true });
  const name = "nivasgo-android-build-run";
  spawnSync("docker", ["rm", "-f", name]);
  const dockerEnv = [
    "APP_VARIANT",
    "EXPO_PUBLIC_API_URL",
    "EXPO_PUBLIC_WEB_URL",
    "NIVASGO_ALLOW_CLEARTEXT",
    "NODE_ENV",
    "NIVASGO_UPLOAD_STORE_PASSWORD",
    "NIVASGO_UPLOAD_KEY_ALIAS",
    "NIVASGO_UPLOAD_KEY_PASSWORD",
  ].flatMap((k) => ["-e", k]);
  await run(
    "docker",
    [
      "create",
      "--name",
      name,
      ...dockerEnv,
      "-e",
      "NIVASGO_UPLOAD_STORE_FILE=/keys-upload.jks",
      ...(googleServices ? ["-e", "GOOGLE_SERVICES_FILE=/google-services.json"] : []),
      "-v",
      "nivasgo-gradle:/root/.gradle",
      "-v",
      "nivasgo-pnpm:/root/.local/share/pnpm",
      "-w",
      "/src",
      image,
      "bash",
      "-ec",
      `corepack pnpm install --frozen-lockfile --node-linker=hoisted --ignore-scripts && cd apps/mobile && corepack pnpm exec expo prebuild --platform android --no-install --clean && cd android && ./gradlew ${task} -PreactNativeArchitectures=${archs} --no-daemon --console=plain`,
    ],
    { cwd: ROOT, env },
    secrets,
  );
  try {
    await run(
      "docker",
      ["cp", join(STAGE, "src") + "\\.", `${name}:/src`],
      { cwd: ROOT, env },
      secrets,
    );
    await run(
      "docker",
      ["cp", sign.storeFile, `${name}:/keys-upload.jks`],
      { cwd: ROOT, env },
      secrets,
    );
    if (googleServices)
      await run(
        "docker",
        ["cp", googleServices, `${name}:/google-services.json`],
        { cwd: ROOT, env },
        secrets,
      );
    await run("docker", ["start", "-a", name], { cwd: ROOT, env }, secrets);
    await run(
      "docker",
      [
        "cp",
        `${name}:/src/apps/mobile/android/app/build/outputs/${outFile}`,
        join(STAGE, "built", outFile.split("/").pop()),
      ],
      { cwd: ROOT, env },
      secrets,
    );
  } finally {
    spawnSync("docker", ["rm", "-f", name]);
  }
  return join(STAGE, "built");
}

async function main() {
  const { target, flags } = parseArgs(process.argv.slice(2));
  if (flags["self-test"]) return selfTest();
  if (target !== "play-aab" && target !== "qa-apk") {
    console.error(
      "usage: node scripts/android-release.mjs play-aab|qa-apk [--api=qa|prod|local] [--arch=...]",
    );
    process.exit(2);
  }
  const api = resolveApi(typeof flags.api === "string" ? flags.api : "qa");
  if (api.cleartext && target === "play-aab")
    throw new Error("a Play bundle can never use plain HTTP (--api=local)");
  const archs =
    typeof flags.arch === "string"
      ? flags.arch
      : target === "play-aab"
        ? "arm64-v8a,armeabi-v7a,x86_64"
        : "arm64-v8a,x86_64";

  const main = mainCheckout();
  const props = join(main, ".local/android-signing.properties");
  if (!existsSync(props))
    throw new Error(
      `signing properties not found: ${props} (storeFile, keyAlias, storePassword, keyPassword)`,
    );
  const sign = parseProperties(readFileSync(props, "utf8"));
  for (const k of ["storeFile", "keyAlias", "storePassword", "keyPassword"])
    if (!sign[k]) throw new Error(`${props} has no ${k}`);
  if (!existsSync(sign.storeFile))
    throw new Error("the keystore named in the properties file does not exist");
  const secrets = [sign.storePassword, sign.keyPassword, sign.keyAlias];

  const app = JSON.parse(readFileSync(join(ROOT, "apps/mobile", "app.json"), "utf8")).expo;
  const version = app.version;
  const versionCode = app.android.versionCode;
  // --variant=preview: the emulator check before merging app changes (com.nivasgo.app.preview, what the Maestro
  // flows open; docs/runbooks/mobile-device-tests.md). Local API only, no push, never in .local/release.
  const preview = flags.variant === "preview";
  if (flags.variant && !preview) throw new Error("--variant takes only preview");
  if (preview && (target !== "qa-apk" || flags.api !== "local"))
    throw new Error("--variant=preview needs qa-apk and --api=local");
  const gsPath =
    typeof flags["google-services"] === "string"
      ? resolve(flags["google-services"])
      : join(main, ".local/google-services.json");
  const googleServices = !preview && existsSync(gsPath) ? gsPath : null;
  if (!googleServices)
    console.warn("android-release: no google-services.json: this build has push notifications OFF");
  const out = resolve(
    typeof flags.out === "string"
      ? flags.out
      : join(main, preview ? ".local/emulator-check" : ".local/release"),
  );
  // Older builds are kept: each new build needs the next versionCode (apps/mobile/app.json).
  if (!preview && existsSync(join(out, outputName(target, version, versionCode))))
    throw new Error(
      `${outputName(target, version, versionCode)} already exists: raise android.versionCode in apps/mobile/app.json`,
    );

  const env = {
    ...process.env,
    APP_VARIANT: preview ? "preview" : "production",
    EXPO_PUBLIC_API_URL: api.api,
    EXPO_PUBLIC_WEB_URL: api.web,
    NIVASGO_ALLOW_CLEARTEXT: api.cleartext ? "1" : "0",
    NIVASGO_UPLOAD_STORE_FILE: sign.storeFile,
    NIVASGO_UPLOAD_STORE_PASSWORD: sign.storePassword,
    NIVASGO_UPLOAD_KEY_ALIAS: sign.keyAlias,
    NIVASGO_UPLOAD_KEY_PASSWORD: sign.keyPassword,
    NODE_ENV: "production",
    ...(googleServices ? { GOOGLE_SERVICES_FILE: googleServices } : {}),
  };
  console.log(
    `android-release: ${target}, API ${api.api}, CPUs ${archs}, version ${version} (${versionCode})`,
  );
  const task = target === "play-aab" ? "bundleRelease" : "assembleRelease";
  const outFile =
    target === "play-aab" ? "bundle/release/app-release.aab" : "apk/release/app-release.apk";
  let built;
  if (process.platform === "win32" && !flags["in-place"]) {
    const dir = await buildInDocker({
      env,
      secrets,
      task,
      archs,
      sign,
      outFile,
      googleServices,
    });
    built = join(dir, outFile.split("/").pop());
  } else {
    const MOBILE = join(ROOT, "apps/mobile");
    if (!flags["no-prebuild"])
      await run(
        "pnpm",
        ["exec", "expo", "prebuild", "--platform", "android", "--no-install", "--clean"],
        { cwd: MOBILE, env },
        secrets,
      );
    await run(
      process.platform === "win32" ? ".\\gradlew.bat" : "./gradlew",
      [task, `-PreactNativeArchitectures=${archs}`, "--no-daemon", "--console=plain"],
      { cwd: join(MOBILE, "android"), env },
      secrets,
    );
    built = join(MOBILE, "android/app/build/outputs", outFile);
  }
  if (!existsSync(built)) throw new Error(`Gradle finished but ${built} is missing`);
  mkdirSync(out, { recursive: true });
  const dest = join(
    out,
    preview ? `NivasGo-${version}-preview.apk` : outputName(target, version, versionCode),
  );
  copyFileSync(built, dest);
  if (!preview) {
    writeSidecar(dest, { target, api: api.api, version, versionCode });
    keepLastBuilds(out, 3);
  }
  console.log(
    `android-release: wrote ${dest} (${Math.round(statSync(dest).size / 1024 / 1024)} MB)`,
  );
}

/** NivasGo-<version>-build<n>.txt next to the file: one line per built file (commit, API, checksum, time). */
/** Keeps the files of the newest `keep` builds (by versionCode) in the release folder; deletes older ones. */
export function buildsToDelete(names, keep) {
  const re = /^NivasGo-.+-v(\d+)\.(aab|apk|txt)$/;
  const codes = [
    ...new Set(
      names
        .map((n) => re.exec(n)?.[1])
        .filter(Boolean)
        .map(Number),
    ),
  ].sort((a, b) => b - a);
  const old = new Set(codes.slice(keep));
  return names.filter((n) => old.has(Number(re.exec(n)?.[1])));
}

function keepLastBuilds(dir, keep) {
  for (const name of buildsToDelete(readdirSync(dir), keep)) {
    rmSync(join(dir, name));
    console.log(`android-release: removed old build ${name} (keeping the last ${keep})`);
  }
}

function writeSidecar(dest, { target, api, version, versionCode }) {
  const git = (...a) => spawnSync("git", a, { cwd: ROOT, encoding: "utf8" }).stdout.trim();
  const commit = git("rev-parse", "HEAD");
  const dirty = git("status", "--porcelain", "--untracked-files=no")
    ? " (uncommitted changes)"
    : "";
  const sidecar = dest.replace(/\.(aab|apk)$/, ".txt");
  const file = dest.split(/[\\/]/).pop();
  const sha256 = createHash("sha256").update(readFileSync(dest)).digest("hex");
  const header = [
    `NivasGo ${version} v${versionCode} (versionCode ${versionCode}): app id com.nivasgo.app, signed with the upload key`,
    "One line per file: checksum, file, target, commit, API, built (UTC).",
    "",
  ];
  const old = existsSync(sidecar) ? readFileSync(sidecar, "utf8").split("\n") : [];
  const lines = old.filter((l) => /^[0-9a-f]{64}  /.test(l) && !l.includes(`  ${file}  `));
  lines.push(
    `${sha256}  ${file}  ${target}  commit ${commit}${dirty}  API ${api}  ${new Date().toISOString().slice(0, 16)}Z`,
  );
  writeFileSync(
    sidecar,
    [...header, ...lines.sort((a, b) => a.split("  ")[1].localeCompare(b.split("  ")[1])), ""].join(
      "\n",
    ),
  );
}

if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  main().catch((e) => {
    console.error(`android-release: ${e.message}`);
    process.exit(1);
  });
}
