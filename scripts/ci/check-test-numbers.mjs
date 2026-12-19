#!/usr/bin/env node
// Fails on an Indian mobile number that is not a fictional +91 9000xxxxxx test number, in seed data, tests,
// e2e specs and shots, Maestro flows, scripts, runbooks and code examples (Srini, 2026-12-05: only 9000
// numbers, so no test or demo ever messages a real person). Ranges: the seed +91 90000 1xxxx, e2e random
// numbers +91 90005 xxxxx, API tests +91 9000 2xxxxx-9xxxxx.
//
//   node scripts/ci/check-test-numbers.mjs              check the repository
//   node scripts/ci/check-test-numbers.mjs --self-test  prove it catches planted numbers (and passes 9000 ones)
//
// Skipped: lock files, binaries, docs/qa (CI run ids), .github (run ids), merged migrations (never edited)
// and Terraform.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";
import { pathToFileURL } from "node:url";

// +91 / 91 / 0 prefix optional; 10 digits starting 6-9, or the spaced form "98765 43210". No letters or
// digits on either side (so ids, hashes and long numbers are not phones).
const PHONE = /(?<![\w+])(?:\+?91[ -]?|0)?([6-9]\d{4}) ?(\d{5})(?![\w])/g;
const SKIP = [
  /(^|\/)pnpm-lock\.yaml$/,
  /\.lock(\.hcl)?$/,
  /\.(png|jpe?g|webp|gif|ico|ttf|otf|woff2?|gz|pdf|zip)$/i,
  /^docs\/qa\//,
  /^\.github\//,
  /^apps\/api\/db\/migrations\//,
  /^infra\/terraform\//,
  /^scripts\/ci\/check-test-numbers\.mjs$/, // its own canaries
  /^scripts\/ci\/check-doc-images\.mjs$/, // its canaries (OCR check of doc screenshots)
];

export function findBadNumbers(text) {
  const bad = [];
  for (const m of text.matchAll(PHONE)) {
    const digits = m[1] + m[2];
    if (!digits.startsWith("9000")) bad.push({ index: m.index, match: m[0] });
  }
  return bad;
}

function selfTest() {
  const planted = [
    "+919876543210",
    'phone = "9811100001"',
    "call +91 98765 43210 now",
    "f(+917000000001)",
    "8361229660",
    "09876543210",
  ];
  const fine = [
    "+919000010001",
    "+91 90000 10001",
    "9000412345",
    "DLT id 1207170000000012345",
    "uuid 0f8fad5b-d9cb-469f-a165-70867728950e",
    "run 47325225708",
  ];
  const missed = planted.filter((s) => findBadNumbers(s).length !== 1);
  const flagged = fine.filter((s) => findBadNumbers(s).length !== 0);
  if (missed.length || flagged.length) {
    console.error("check-test-numbers self-test FAILED", { missed, flagged });
    process.exit(1);
  }
  console.log(
    `check-test-numbers self-test: ${planted.length} planted caught, ${fine.length} fine passed`,
  );
}

function main() {
  const files = execFileSync("git", ["ls-files", "-z"], { encoding: "utf8" })
    .split("\0")
    .filter((f) => f && !SKIP.some((re) => re.test(f)));
  let count = 0;
  for (const file of files) {
    let text;
    try {
      text = readFileSync(file, "utf8");
    } catch {
      continue;
    }
    if (text.includes("\0")) continue; // binary
    for (const { index, match } of findBadNumbers(text)) {
      const line = text.slice(0, index).split("\n").length;
      // Never print the whole number: it may be a real person's.
      const masked = match.replace(/\d(?=[\d ]{4})/g, "X");
      console.error(`${file}:${line}: ${masked} is not a +91 9000xxxxxx test number`);
      count++;
    }
  }
  if (count) {
    console.error(
      `${count} Indian mobile number(s) outside +91 9000xxxxxx. Use a fictional 9000 number.`,
    );
    process.exit(1);
  }
  console.log(`check-test-numbers: ${files.length} files, only +91 9000xxxxxx numbers`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--self-test")) selfTest();
  else main();
}
