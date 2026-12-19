#!/usr/bin/env node
// Screenshots in the repo come only from seed demo accounts (fake names, emails, numbers); shots from the
// real QA accounts stay private (Srini, 2026-12-18; the repo is public). This OCRs images added or changed
// under docs/ and store/ (the Play listing screenshots) and fails on a real QA address ("srinivas3350"), a Gmail address, or an Indian mobile number
// outside the fictional +91 9000xxxxxx range (same matcher as check-test-numbers.mjs).
//
//   node scripts/ci/check-doc-images.mjs              images changed against the PR base (or the pushed commit)
//   node scripts/ci/check-doc-images.mjs --all        every image under docs/ and store/
//   node scripts/ci/check-doc-images.mjs --self-test  prove the text rules catch planted values
//
// Needs tesseract and python3 with Pillow (CI: apt-get install tesseract-ocr python3-pil); PNGs taller than
// tesseract's 32767 px limit are cut into slices first. Findings are printed masked.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { findBadNumbers } from "./check-test-numbers.mjs";

const ROOTS = ["docs", "store"];
const IMAGE = /^(docs|store)\/.*\.(png|jpe?g|webp)$/i;
const WORDS = [
  [/srinivas\s?3350/i, "a real QA account address (srinivas3350)"],
  [/@\s?gmail\s?\.\s?c(om|orn)/i, "a Gmail address"],
];

export function findings(text) {
  const out = WORDS.filter(([re]) => re.test(text)).map(([, why]) => why);
  for (const { match } of findBadNumbers(text)) {
    out.push(`a real-looking mobile number (…${match.replace(/\D/g, "").slice(-2)})`);
  }
  return out;
}

function selfTest() {
  const planted = [
    "Email srinivas3350+tenant@example.org",
    "someone@gmail.com",
    "Owner • +91 98765 43210",
    "mobile +917000000001",
  ];
  const fine = [
    "demo9000019997@example.com",
    "Ramesh K. • +919000010001",
    "+91 90000 19996",
    "Rent ₹1,38,500 · BK-ZSFZDZ",
    "Srinivas Tenant",
  ];
  const missed = planted.filter((s) => findings(s).length === 0);
  const flagged = fine.filter((s) => findings(s).length !== 0);
  if (missed.length || flagged.length) {
    console.error("check-doc-images self-test FAILED", { missed, flagged });
    process.exit(1);
  }
  console.log(
    `check-doc-images self-test: ${planted.length} planted caught, ${fine.length} fine passed`,
  );
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8" });
}

function changedImages() {
  if (process.argv.includes("--all"))
    return git("ls-files", "-z", ...ROOTS)
      .split("\0")
      .filter((f) => IMAGE.test(f));
  const base = process.env.GITHUB_BASE_REF
    ? `origin/${process.env.GITHUB_BASE_REF}...HEAD`
    : "HEAD^1..HEAD";
  return git("diff", "--name-only", "-z", "--diff-filter=AM", base, "--", "docs")
    .split("\0")
    .filter((f) => IMAGE.test(f));
}

function tesseract(file) {
  return execFileSync("tesseract", [file, "stdout", "--psm", "11"], {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 32 * 1024 * 1024,
  });
}

/** OCR text of an image; a PNG taller than 30000 px is cut into 20000 px slices (tesseract stops at 32767). */
export function ocr(file) {
  const head = readFileSync(file).subarray(0, 24);
  const isPng = head.subarray(1, 4).toString() === "PNG";
  if (!isPng || head.readUInt32BE(20) <= 30000) return tesseract(file);
  const dir = mkdtempSync(join(tmpdir(), "doc-ocr-"));
  try {
    const slice =
      "import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1])\n" +
      "for i, y in enumerate(range(0, im.height, 20000)):\n" +
      "    im.crop((0, y, im.width, min(y + 20000, im.height))).save(f'{sys.argv[2]}/part-{i:03d}.png')";
    execFileSync("python3", ["-c", slice, file, dir]);
    return readdirSync(dir)
      .sort()
      .map((p) => tesseract(join(dir, p)))
      .join("\n");
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
}

function main() {
  const files = changedImages();
  let bad = 0;
  for (const file of files) {
    const text = ocr(file);
    for (const why of new Set(findings(text))) {
      console.error(`${file}: shows ${why}`);
      bad++;
    }
  }
  if (bad) {
    console.error(
      `${bad} finding(s). Repo screenshots use seed demo accounts only; keep real-account shots in the private scratchpad folder.`,
    );
    process.exit(1);
  }
  console.log(
    `check-doc-images: ${files.length} new or changed image(s) under docs/ and store/, no real addresses or numbers`,
  );
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--self-test")) selfTest();
  else main();
}
