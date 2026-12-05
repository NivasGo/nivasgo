#!/usr/bin/env node
// Dependency audit gate for dev/build-only packages (docs/PLAYBOOK.md, "Dependency advisories").
//
//   runtime (production) dependencies, high or critical: the CI step `pnpm audit --prod --audit-level high`
//     fails at once. This script does not handle them.
//   dev/build-only dependencies, high or critical: this script opens (or reopens) one GitHub issue per
//     advisory, labelled `dependency-advisory`, with a deadline 14 days after it was first seen, and fails
//     only once the deadline has passed. On main, issues whose advisory is gone are closed.
//
// Reviewed exceptions in pnpm-workspace.yaml (auditConfig.ignoreGhsas) are already left out by pnpm audit.
// Without a GitHub token (local runs) it only reports. `--self-test` checks the decision logic offline.
import { execFileSync } from "node:child_process";
import assert from "node:assert/strict";

const LABEL = "dependency-advisory";
const GRACE_DAYS = 14;
const SERIOUS = new Set(["high", "critical"]);

/** Advisories of pnpm audit JSON at high/critical, keyed by GHSA id. */
export function serious(auditJson) {
  const out = new Map();
  for (const a of Object.values(auditJson.advisories ?? {})) {
    if (!SERIOUS.has(a.severity) || !a.github_advisory_id) continue;
    const paths = (a.findings ?? []).flatMap((f) => f.paths ?? []);
    out.set(a.github_advisory_id, {
      id: a.github_advisory_id,
      severity: a.severity,
      module: a.module_name,
      patched: a.patched_versions ?? "",
      paths: paths.slice(0, 5),
    });
  }
  return out;
}

/** Dev/build-only = serious in the full audit but not in the production-only audit. */
export function devOnly(all, prod) {
  return [...all.values()].filter((a) => !prod.has(a.id));
}

export function addDays(isoDate, days) {
  const d = new Date(`${isoDate}T00:00:00Z`);
  d.setUTCDate(d.getUTCDate() + days);
  return d.toISOString().slice(0, 10);
}

export function deadlineOf(issue) {
  const m = /^Deadline: (\d{4}-\d{2}-\d{2})/m.exec(issue?.body ?? "");
  return m ? m[1] : null;
}

/**
 * What to do. `issues` are this label's issues (any state) as { number, title, state, body }.
 * Returns { create: [advisory], reopen: [{issue, advisory}], close: [issue], overdue: [{advisory, deadline}] }.
 * The deadline is written in the issue body when it is opened; a missing one counts from today.
 */
export function plan(advisories, issues, today, { onMain }) {
  const byId = new Map();
  for (const i of issues) {
    const id = /GHSA-[\w-]+/.exec(i.title)?.[0];
    if (id && (!byId.has(id) || i.state === "OPEN")) byId.set(id, i);
  }
  const result = { create: [], reopen: [], close: [], overdue: [] };
  const current = new Set(advisories.map((a) => a.id));
  for (const a of advisories) {
    const issue = byId.get(a.id);
    if (!issue) result.create.push(a);
    else if (issue.state !== "OPEN") result.reopen.push({ issue, advisory: a });
    const deadline = deadlineOf(issue) ?? addDays(today, GRACE_DAYS);
    if (today > deadline) result.overdue.push({ advisory: a, deadline });
  }
  if (onMain) {
    for (const [id, issue] of byId)
      if (issue.state === "OPEN" && !current.has(id)) result.close.push(issue);
  }
  return result;
}

export function issueTitle(a) {
  return `Dev dependency advisory ${a.id}: ${a.module} (${a.severity})`;
}

export function issueBody(a, deadline) {
  return [
    `Deadline: ${deadline}`,
    "",
    `\`${a.module}\` has a **${a.severity}** advisory (https://github.com/advisories/${a.id}). It reaches only`,
    "dev/build-time dependencies, so CI keeps passing until the deadline above (14 days after it was first",
    "seen); after that the `Dependency audit` CI job fails on every PR until it is fixed.",
    "",
    `Patched versions: \`${a.patched || "none yet"}\``,
    "",
    "Paths:",
    ...a.paths.map((p) => `- \`${p}\``),
    "",
    "Fix: update the parent package, or add a `pnpm.overrides` entry to a patched release that is at least",
    "14 days old (docs/PLAYBOOK.md). An exception (auditConfig.ignoreGhsas) needs Srini's OK and an end date.",
    "This issue closes itself when the advisory is gone from main.",
  ].join("\n");
}

function audit(args) {
  try {
    return JSON.parse(
      execFileSync("pnpm", ["audit", "--json", ...args], {
        encoding: "utf8",
        shell: process.platform === "win32",
        maxBuffer: 64 << 20,
      }),
    );
  } catch (e) {
    if (e.stdout) return JSON.parse(e.stdout); // pnpm audit exits 1 when it finds anything
    throw e;
  }
}

function gh(args, input) {
  return execFileSync("gh", args, { encoding: "utf8", input, stdio: ["pipe", "pipe", "pipe"] });
}

/** Issue writes fail on tokens without issues:write (Dependabot PRs): warn, never fail the gate for it. */
function tryGh(what, args, input) {
  try {
    return gh(args, input);
  } catch (e) {
    console.warn(
      `could not ${what} (token without issues:write?): ${String(e.stderr || e.message).split("\n")[0]}`,
    );
    return null;
  }
}

function selfTest() {
  const adv = (id, severity = "high") => ({
    github_advisory_id: id,
    severity,
    module_name: "m",
    findings: [{ paths: ["a>m"] }],
  });
  const all = serious({
    advisories: {
      1: adv("GHSA-aaaa"),
      2: adv("GHSA-bbbb", "critical"),
      3: adv("GHSA-low", "moderate"),
    },
  });
  const prod = serious({ advisories: { 2: adv("GHSA-bbbb", "critical") } });
  const dev = devOnly(all, prod);
  assert.deepEqual(
    dev.map((a) => a.id),
    ["GHSA-aaaa"],
    "runtime and moderate advisories are not dev-only serious",
  );
  const today = "2026-12-04";
  let p = plan(dev, [], today, { onMain: false });
  assert.equal(p.create.length, 1);
  assert.equal(p.overdue.length, 0, "a new advisory is within its 14 days");
  const open = (deadline, state = "OPEN") => ({
    number: 7,
    title: issueTitle(dev[0]),
    state,
    body: issueBody(dev[0], deadline),
  });
  assert.equal(deadlineOf(open("2026-12-18")), "2026-12-18");
  p = plan(dev, [open("2026-12-18")], today, { onMain: false });
  assert.deepEqual([p.create.length, p.reopen.length, p.overdue.length], [0, 0, 0]);
  p = plan(dev, [open("2026-12-04")], today, { onMain: false });
  assert.equal(p.overdue.length, 0, "the deadline day itself still passes");
  p = plan(dev, [open("2026-12-03")], today, { onMain: false });
  assert.equal(p.overdue.length, 1, "the day after the deadline fails");
  p = plan(dev, [open("2026-12-01", "CLOSED")], today, { onMain: false });
  assert.equal(p.reopen.length, 1, "a closed issue is reopened when the advisory comes back");
  assert.equal(p.overdue.length, 1, "and keeps its original deadline");
  p = plan([], [open("2026-12-18")], today, { onMain: false });
  assert.equal(p.close.length, 0, "PR runs never close issues");
  p = plan([], [open("2026-12-18")], today, { onMain: true });
  assert.equal(p.close.length, 1, "main closes the issue once the advisory is gone");
  assert.equal(addDays("2026-12-25", 14), "2027-01-08");
  console.log("audit-dev-deadline self-test passed");
}

function main() {
  if (process.argv.includes("--self-test")) return selfTest();
  const today = new Date().toISOString().slice(0, 10);
  const dev = devOnly(serious(audit([])), serious(audit(["--prod"])));
  const canWrite =
    Boolean(process.env.GH_TOKEN || process.env.GITHUB_TOKEN) &&
    Boolean(process.env.GITHUB_REPOSITORY);
  const onMain = process.env.GITHUB_REF === "refs/heads/main";
  let issues = [];
  if (canWrite) {
    issues = JSON.parse(
      gh([
        "issue",
        "list",
        "--label",
        LABEL,
        "--state",
        "all",
        "--limit",
        "200",
        "--json",
        "number,title,state,body",
      ]),
    );
  }
  const p = plan(dev, issues, today, { onMain });
  if (canWrite) {
    if (p.create.length) {
      try {
        gh([
          "label",
          "create",
          LABEL,
          "--color",
          "B42318",
          "--description",
          "Dev/build-only dependency advisory with a 14-day deadline",
        ]);
      } catch {
        /* exists */
      }
    }
    for (const a of p.create) {
      const url = tryGh(
        `open an issue for ${a.id}`,
        ["issue", "create", "--title", issueTitle(a), "--label", LABEL, "--body-file", "-"],
        issueBody(a, addDays(today, GRACE_DAYS)),
      );
      if (url) console.log(`opened ${url.trim()} for ${a.id}`);
    }
    for (const { issue, advisory } of p.reopen) {
      tryGh(`reopen #${issue.number}`, [
        "issue",
        "reopen",
        String(issue.number),
        "--comment",
        `${advisory.id} is back in the dev dependencies. The deadline stays ${deadlineOf(issue) ?? "as written"}.`,
      ]);
      console.log(`reopened #${issue.number} for ${advisory.id}`);
    }
    for (const issue of p.close) {
      tryGh(`close #${issue.number}`, [
        "issue",
        "close",
        String(issue.number),
        "--comment",
        "The advisory is gone from main's dependencies.",
      ]);
      console.log(`closed #${issue.number}`);
    }
  } else {
    console.log("No GitHub token: reporting only (no issues opened or closed).");
  }
  for (const a of dev)
    console.log(`dev-only ${a.severity}: ${a.id} ${a.module} (${a.paths[0] ?? ""})`);
  if (!dev.length) console.log("No high or critical advisories in dev/build-only dependencies.");
  if (p.overdue.length) {
    for (const { advisory, deadline } of p.overdue)
      console.error(`OVERDUE since ${deadline}: ${advisory.id} ${advisory.module}`);
    process.exit(1);
  }
}

if (
  import.meta.url === `file://${process.argv[1]}` ||
  process.argv[1]?.endsWith("audit-dev-deadline.mjs")
)
  main();
