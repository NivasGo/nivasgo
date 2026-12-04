#!/usr/bin/env node
// Lighthouse accessibility scores for the public pages (report only; never fails the build).
//
//   node scripts/ci/lighthouse-a11y.mjs http://localhost:3100
//
// Uses Playwright's Chromium (CHROME_PATH) and a pinned Lighthouse through npx. Writes a table to
// $GITHUB_STEP_SUMMARY (or stdout) and lighthouse-a11y.json; pages under 95 are marked.
import { execFileSync } from "node:child_process";
import { appendFileSync, writeFileSync } from "node:fs";

const LIGHTHOUSE = "lighthouse@12.6.1";
const TARGET = 95;
const base = (process.argv[2] ?? "http://localhost:3100").replace(/\/$/, "");
const PAGES = [
  "/",
  "/search?city=hyderabad",
  "/help",
  "/help/booking-amount",
  "/contact",
  "/safety",
  "/owners",
  "/owners/pricing",
  "/app",
  "/legal/terms",
  "/legal/privacy",
  "/legal/grievance",
  "/transparency",
];

const rows = [];
for (const path of PAGES) {
  try {
    const out = execFileSync(
      "npx",
      [
        "-y",
        LIGHTHOUSE,
        `${base}${path}`,
        "--only-categories=accessibility",
        "--output=json",
        "--quiet",
        "--chrome-flags=--headless=new --no-sandbox",
      ],
      { encoding: "utf8", maxBuffer: 64 * 1024 * 1024, shell: process.platform === "win32" },
    );
    const report = JSON.parse(out);
    const score = Math.round((report.categories.accessibility.score ?? 0) * 100);
    const failing = Object.values(report.audits)
      .filter((a) => a.score === 0 && a.details?.type === "table")
      .map((a) => a.id);
    rows.push({ path, score, failing });
  } catch (e) {
    rows.push({
      path,
      score: null,
      failing: [`lighthouse failed: ${String(e.message).slice(0, 80)}`],
    });
  }
}

const table = [
  `### Lighthouse accessibility (target ${TARGET}, report only)`,
  "",
  "| Page | Score | Failing audits |",
  "|---|---|---|",
  ...rows.map(
    (r) =>
      `| \`${r.path}\` | ${r.score == null ? "—" : r.score < TARGET ? `**${r.score}** ⚠` : r.score} | ${r.failing.join(", ")} |`,
  ),
].join("\n");
writeFileSync("lighthouse-a11y.json", JSON.stringify(rows, null, 2));
if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${table}\n`);
console.log(table);
