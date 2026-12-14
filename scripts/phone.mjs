#!/usr/bin/env node
// Phone test helper (adb: a real phone or the emulator) with a password guard. Written after a test password
// was typed into the Home "Where" field and photographed (Srini, 2026-12-11). The rules it enforces:
//   - a password is read from .local/test-passwords.txt only (last line; git-ignored), never from argv/env;
//   - it is typed only into a focused password field: the run FAILS if the focused field isn't one;
//   - after typing, no visible text on screen may contain it (else the field is cleared and the run fails);
//   - no screenshot until the login has completed (`login-done` sees no password field), and never a
//     screenshot while any test password is visible as text.
// Nothing it prints can carry a secret: every line goes through `redact` (test passwords and 6-digit login codes),
// and a failed adb call prints only its exit status, never its output. `--self-test` proves it by running this
// script against a fake adb that echoes the password and a code.
//
//   node scripts/phone.mjs type-password       tap the password field first; types the password into it
//   node scripts/phone.mjs login-done          after tapping "Log in": checks the login finished
//   node scripts/phone.mjs shot <file.png>     screenshot (refused while a login is pending or a password shows)
//   node scripts/phone.mjs --self-test         prove the guard on planted screens
//
// Device: ANDROID_SERIAL picks the phone (adb reads it); ADB overrides the adb path.
import { execFileSync, spawnSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

const ROOT = join(dirname(fileURLToPath(import.meta.url)), "..");
// The self-test points these at a temporary folder; nothing else can move them.
const SELF_TEST_DIR = process.env.PHONE_SELF_TEST_DIR;
const PASSWORDS = join(SELF_TEST_DIR ?? join(ROOT, ".local"), "test-passwords.txt");
const PENDING = join(SELF_TEST_DIR ?? join(ROOT, ".local"), "phone-login-pending");
// ADB may name a .mjs file (the self-test's fake adb), run with this Node.
const ADB_CMD = process.env.ADB?.endsWith(".mjs")
  ? [process.execPath, process.env.ADB]
  : [process.env.ADB || "adb"];

// --- pure parts (self-tested) -----------------------------------------------------------------------

const ATTR = /([\w-]+)="([^"]*)"/g;
const unescapeXml = (s) =>
  s
    .replace(/&quot;/g, '"')
    .replace(/&apos;/g, "'")
    .replace(/&lt;/g, "<")
    .replace(/&gt;/g, ">")
    .replace(/&#(\d+);/g, (_, d) => String.fromCharCode(Number(d)))
    .replace(/&amp;/g, "&");

/** Nodes of a `uiautomator dump`: { text, desc, cls, focused, password }. */
export function parseNodes(xml) {
  const nodes = [];
  for (const tag of xml.match(/<node\b[^>]*>/g) ?? []) {
    const a = {};
    for (const [, k, v] of tag.matchAll(ATTR)) a[k] = unescapeXml(v);
    nodes.push({
      text: a.text ?? "",
      desc: a["content-desc"] ?? "",
      cls: a.class ?? "",
      focused: a.focused === "true",
      password: a.password === "true",
    });
  }
  return nodes;
}

/** Why the password may not be typed now, or null when the focused node is a password field. */
export function refuseTyping(nodes) {
  const focused = nodes.filter((n) => n.focused);
  if (focused.length === 0) return "no field has focus: tap the password field first";
  if (!focused.some((n) => n.password)) return "the focused field is not a password field";
  return null;
}

const PIECE = 8; // a visible run of this many password characters is a leak (focus moved mid-typing)

/** True when any secret, or any 8-character piece of one, shows as visible text or description. */
export function leaks(nodes, secrets) {
  const pieces = new Set();
  for (const s of secrets) {
    if (s.length <= PIECE) pieces.add(s);
    else for (let i = 0; i + PIECE <= s.length; i++) pieces.add(s.slice(i, i + PIECE));
  }
  const live = [...pieces].filter((p) => p.length >= 6);
  return nodes.some((n) => live.some((p) => n.text.includes(p) || n.desc.includes(p)));
}

/** A password field is still on screen (the login has not completed). */
export const loginPending = (nodes) => nodes.some((n) => n.password);

/** Output can never carry a test password (or an 8-character piece of one) or a 6-digit login code. */
export function redact(text, secrets) {
  let out = String(text).replace(/(?<!\d)\d{6}(?!\d)/g, "••••••");
  for (const s of secrets) {
    if (s.length < 6) continue;
    out = out.split(s).join("•••");
    for (let i = 0; i + PIECE <= s.length; i++) out = out.split(s.slice(i, i + PIECE)).join("•••");
  }
  return out;
}

/** Test passwords are generated as Ng-<hex>-Test: only these characters, so `input text` needs no escaping. */
export const typeable = (s) => /^[A-Za-z0-9._-]{8,64}$/.test(s);

// --- device ------------------------------------------------------------------------------------------

class AdbError extends Error {}

/** A failed call says only which step and its exit status: adb's output can hold what the phone showed or typed. */
function adb(args, opts = {}) {
  try {
    return execFileSync(ADB_CMD[0], [...ADB_CMD.slice(1), ...args], {
      stdio: ["ignore", "pipe", "pipe"],
      ...opts,
    });
  } catch (e) {
    throw new AdbError(`adb ${args[0]} failed (exit ${e.status ?? "?"})`);
  }
}

function screen() {
  adb(["shell", "uiautomator", "dump", "/sdcard/ng-ui.xml"]);
  const xml = adb(["exec-out", "cat", "/sdcard/ng-ui.xml"]).toString("utf8");
  adb(["shell", "rm", "-f", "/sdcard/ng-ui.xml"]);
  return parseNodes(xml);
}

function knownSecrets() {
  try {
    return secrets();
  } catch {
    return [];
  }
}

function say(line) {
  console.log(redact(line, knownSecrets()));
}

function secrets() {
  if (!existsSync(PASSWORDS))
    fail(`no ${PASSWORDS}: create it with the test password on the last line`);
  return readFileSync(PASSWORDS, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/\s/.test(l)); // the password lines (the header line has spaces)
}

function fail(why) {
  console.error(redact(`phone: ${why}`, existsSync(PASSWORDS) ? readPasswordsQuietly() : []));
  process.exit(1);
}

function readPasswordsQuietly() {
  return readFileSync(PASSWORDS, "utf8")
    .split(/\r?\n/)
    .map((l) => l.trim())
    .filter((l) => l && !/\s/.test(l));
}

function typePassword() {
  const all = secrets();
  const password = all.at(-1);
  if (!password) fail(`no password line in ${PASSWORDS}`);
  if (!typeable(password))
    fail("password NOT typed: use a generated Ng-<hex>-Test password (A-Z a-z 0-9 . _ -)");
  const why = refuseTyping(screen());
  if (why) fail(`password NOT typed: ${why}`);
  mkdirSync(dirname(PENDING), { recursive: true });
  writeFileSync(PENDING, new Date().toISOString());
  // Through the device shell's stdin, so the password is not in adb's command line on this PC.
  adb(["shell"], { input: `input text ${password}\nexit\n`, stdio: ["pipe", "pipe", "pipe"] });
  // On a failure below the login stays pending, so no screenshot is possible until a person fixes it.
  const after = screen();
  if (leaks(after, all))
    fail("the password (or part of it) shows as visible text: clear it by hand");
  if (refuseTyping(after))
    fail("focus left the password field while typing: check and clear by hand");
  say("phone: password typed into the focused password field");
}

function loginDone() {
  const nodes = screen();
  if (loginPending(nodes)) fail("a password field is still on screen: the login has not completed");
  if (leaks(nodes, secrets())) fail("a test password shows on screen");
  rmSync(PENDING, { force: true });
  say("phone: login completed; screenshots allowed");
}

function shot(file) {
  if (!file) fail("usage: node scripts/phone.mjs shot <file.png>");
  // Node on Windows reads a Git Bash path /c/x as C:\c\x: refuse it instead of writing to the wrong folder.
  if (process.platform === "win32" && /^\/[a-z]\//i.test(file))
    fail(`use a Windows path (C:/...), not ${file.slice(0, 3)}...`);
  if (/^c:\\c(\\|$)/i.test(resolve(file)))
    fail("refusing a path under C:\\c\\ (a mis-converted /c/ path)");
  if (existsSync(PENDING))
    fail("screenshot refused: a login is pending (run `login-done` after it completes)");
  if (existsSync(PASSWORDS) && leaks(screen(), secrets()))
    fail("screenshot refused: a test password shows on screen");
  mkdirSync(dirname(file), { recursive: true });
  writeFileSync(file, adb(["exec-out", "screencap", "-p"], { maxBuffer: 64 * 1024 * 1024 }));
  say(`phone: ${file}`);
}

// --- self-test ---------------------------------------------------------------------------------------

function selfTest() {
  const pw = "Ng-0123456789ab-Test";
  const node = (attrs) =>
    `<node index="0" text="${attrs.text ?? ""}" content-desc="${attrs.desc ?? ""}" class="${attrs.cls ?? "android.widget.EditText"}" focused="${attrs.focused ?? false}" password="${attrs.password ?? false}" bounds="[0,0][1,1]" />`;
  const xml = (...n) => `<?xml version='1.0'?><hierarchy rotation="0">${n.join("")}</hierarchy>`;
  const checks = [
    ["nothing focused → refuse", refuseTyping(parseNodes(xml(node({ password: true })))) !== null],
    [
      "Where field focused → refuse",
      refuseTyping(parseNodes(xml(node({ focused: true }), node({ password: true })))) !== null,
    ],
    [
      "password field focused → allow",
      refuseTyping(parseNodes(xml(node({ focused: true, password: true })))) === null,
    ],
    ["password in visible text → leak", leaks(parseNodes(xml(node({ text: `x ${pw}` }))), [pw])],
    ["password in description → leak", leaks(parseNodes(xml(node({ desc: pw }))), [pw])],
    [
      "masked field → no leak",
      !leaks(parseNodes(xml(node({ text: "••••", password: true }))), [pw]),
    ],
    [
      "escaped xml text → leak",
      leaks(parseNodes(xml(node({ text: "Ng-a&amp;b-Test" }))), ["Ng-a&b-Test"]),
    ],
    [
      "password field shown → login pending",
      loginPending(parseNodes(xml(node({ password: true })))),
    ],
    [
      "no password field → login done",
      !loginPending(parseNodes(xml(node({ text: "Today", cls: "android.widget.TextView" })))),
    ],
    [
      "part of the password visible → leak",
      leaks(parseNodes(xml(node({ text: "0123456789" }))), [pw]),
    ],
    ["short unrelated text → no leak", !leaks(parseNodes(xml(node({ text: "Ng-Test" }))), [pw])],
    [
      "focus moved after typing → refuse",
      refuseTyping(parseNodes(xml(node({ password: true }), node({ focused: true })))) !== null,
    ],
    ["generated password is typeable", typeable(pw)],
    [
      "%, spaces and shell characters refused",
      [
        "Ng-ab%s12-Test",
        "a b c d e f",
        "x;rm -rf ab",
        "pa$$word12",
        "ab`id`cdef",
        "a'bcdefgh",
      ].every((p) => !typeable(p)),
    ],
  ];
  checks.push(
    ["redact hides a password", !redact(`x ${pw} y`, [pw]).includes("0123456789")],
    ["redact hides a login code", !/482913/.test(redact("Your code is 482913.", []))],
    ...outputChecks(pw),
  );
  const failed = checks.filter(([, ok]) => !ok).map(([name]) => name);
  if (failed.length) {
    console.error("phone self-test FAILED:", failed);
    process.exit(1);
  }
  console.log(`phone self-test: ${checks.length} checks passed`);
}

/** Runs this script for real against a fake adb that puts the password and a login code everywhere it can
 * (the screen, its stderr, a failing exit) and checks neither ever reaches stdout or stderr. */
function outputChecks(pw) {
  const code = "482913";
  const dir = mkdtempSync(join(tmpdir(), "ng-phone-selftest-"));
  try {
    writeFileSync(join(dir, "test-passwords.txt"), `Test passwords (one per line)\n${pw}\n`);
    const fake = join(dir, "fake-adb.mjs");
    writeFileSync(
      fake,
      `import { readFileSync } from "node:fs";
const args = process.argv.slice(2);
const mode = process.env.FAKE_ADB;
const node = (a) => '<node index="0" text="' + a.text + '" content-desc="" class="android.widget.EditText" focused="' + a.focused + '" password="' + a.password + '" bounds="[0,0][1,1]" />';
const xml = (n) => "<?xml version='1.0'?><hierarchy rotation=\\"0\\">" + n + "</hierarchy>";
if (args[0] === "exec-out" && args[1] === "cat") {
  process.stdout.write(mode === "screen" ? xml(node({ text: "Code ${code} pw ${pw}", focused: false, password: false }))
                                         : xml(node({ text: "", focused: true, password: true })));
} else if (args[0] === "shell" && args.length === 1) {
  const typed = readFileSync(0, "utf8");
  process.stderr.write("sh: echo " + typed + " code ${code}");
  process.exit(3);
}
`,
    );
    const run = (cmd, mode, ...more) => {
      const r = spawnSync(process.execPath, [fileURLToPath(import.meta.url), cmd, ...more], {
        encoding: "utf8",
        env: { ...process.env, ADB: fake, FAKE_ADB: mode, PHONE_SELF_TEST_DIR: dir },
      });
      const out = `${r.stdout}${r.stderr}`;
      return (
        r.status !== 0 &&
        out.includes("phone:") &&
        !out.includes(code) &&
        !leaks([{ text: out, desc: "" }], [pw])
      );
    };
    return [
      ["typing fails: adb's output (password, code) not printed", run("type-password", "typing")],
      ["login-done: password and code on screen not printed", run("login-done", "screen")],
      [
        "shot refused: password and code on screen not printed",
        run("shot", "screen", join(dir, "shot.png")),
      ],
    ];
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

const [cmd, arg] = process.argv.slice(2);
try {
  if (cmd === "--self-test") selfTest();
  else if (cmd === "type-password") typePassword();
  else if (cmd === "login-done") loginDone();
  else if (cmd === "shot") shot(arg);
  else
    fail(
      "usage: node scripts/phone.mjs type-password | login-done | shot <file.png> | --self-test",
    );
} catch (e) {
  // Never the error's own text or stack: it can quote adb's output.
  fail(e instanceof AdbError ? e.message : `stopped (${e?.constructor?.name ?? "error"})`);
}
