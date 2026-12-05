#!/usr/bin/env node
// Deploy main to the staging box over AWS SSM Run Command (no SSH), then run the read-only smoke test
// through Cloudflare. docs/runbooks/launch-plan.md, "Deploy to the staging box".
//
//   pnpm staging:deploy                      # the current origin/main
//   pnpm staging:deploy -- --sha <commit>    # a specific commit of main
//
// Needs: the AWS CLI v2 logged in to the staging account (ssm:SendCommand, ssm:GetCommandInvocation,
// ec2:DescribeInstances) and STAGING_DOMAIN (e.g. nivasgo.in) for the smoke URLs. The box is found by its
// Name tag (nivasgo-staging-box) unless NIVASGO_STAGING_INSTANCE_ID is set. Nothing secret passes through
// here: the box reads its secrets from /opt/nivasgo/staging.env. Node 24, no dependencies.
import { execFileSync, spawnSync } from "node:child_process";

const REGION = process.env.AWS_REGION ?? "ap-south-1";
const TIMEOUT_S = 3600;

function sh(cmd, args) {
  return execFileSync(cmd, args, { encoding: "utf8", stdio: ["ignore", "pipe", "inherit"] }).trim();
}
function aws(args) {
  return JSON.parse(sh("aws", [...args, "--region", REGION, "--output", "json"]));
}
const log = (m) => console.log(`[${new Date().toISOString().slice(11, 19)}] ${m}`);

const shaArg = process.argv.indexOf("--sha");
const sha =
  shaArg > 0
    ? process.argv[shaArg + 1]
    : sh("git", ["ls-remote", "https://github.com/NivasGo/nivasgo.git", "refs/heads/main"]).split(
        /\s/,
      )[0];
if (!/^[0-9a-f]{40}$/.test(sha ?? "")) {
  console.error(`Not a full commit sha: ${sha}`);
  process.exit(2);
}
const domain = process.env.STAGING_DOMAIN;
if (!domain) {
  console.error("Set STAGING_DOMAIN (e.g. nivasgo.in) for the smoke test URLs");
  process.exit(2);
}

let instance = process.env.NIVASGO_STAGING_INSTANCE_ID;
if (!instance) {
  const r = aws([
    "ec2",
    "describe-instances",
    "--filters",
    "Name=tag:Name,Values=nivasgo-staging-box",
    "Name=instance-state-name,Values=running",
    "--query",
    "Reservations[].Instances[].InstanceId",
  ]);
  if (r.length !== 1) {
    console.error(`Expected one running nivasgo-staging-box instance, found ${r.length}`);
    process.exit(1);
  }
  instance = r[0];
}

log(`deploying ${sha.slice(0, 12)} to ${instance}`);
// The box fetches main and runs the deploy script of that very commit.
const commands = [
  "set -euo pipefail",
  "test -d /opt/nivasgo/src/.git || git clone -q https://github.com/NivasGo/nivasgo.git /opt/nivasgo/src",
  "cd /opt/nivasgo/src && git fetch -q origin main",
  `git -C /opt/nivasgo/src merge-base --is-ancestor ${sha} origin/main`,
  `git -C /opt/nivasgo/src show ${sha}:infra/staging-box/deploy-on-box.sh > /tmp/deploy-on-box.sh`,
  `bash /tmp/deploy-on-box.sh ${sha}`,
];
const send = aws([
  "ssm",
  "send-command",
  "--instance-ids",
  instance,
  "--document-name",
  "AWS-RunShellScript",
  "--comment",
  `nivasgo staging deploy ${sha.slice(0, 12)}`,
  "--timeout-seconds",
  "600",
  "--parameters",
  JSON.stringify({ commands, executionTimeout: [String(TIMEOUT_S)] }),
]);
const commandId = send.Command.CommandId;

const started = Date.now();
let inv;
for (;;) {
  await new Promise((r) => setTimeout(r, 15_000));
  try {
    inv = aws([
      "ssm",
      "get-command-invocation",
      "--command-id",
      commandId,
      "--instance-id",
      instance,
    ]);
  } catch {
    continue; // InvocationDoesNotExist for the first seconds
  }
  if (!["Pending", "InProgress", "Delayed"].includes(inv.Status)) break;
  if ((Date.now() - started) / 1000 > TIMEOUT_S + 120) {
    console.error("Timed out waiting for the box");
    process.exit(1);
  }
  log(`box: ${inv.Status}`);
}
console.log(inv.StandardOutputContent.split("\n").slice(-40).join("\n"));
if (inv.Status !== "Success") {
  console.error(inv.StandardErrorContent.split("\n").slice(-30).join("\n"));
  console.error(
    `Deploy ${inv.Status} (exit ${inv.ResponseCode}). Full output: aws ssm get-command-invocation --command-id ${commandId} --instance-id ${instance}`,
  );
  process.exit(1);
}

log("smoke test through Cloudflare (read-only)");
const smoke = spawnSync(process.execPath, ["scripts/smoke.mjs"], {
  stdio: "inherit",
  env: {
    ...process.env,
    API_URL: `https://api-staging.${domain}`,
    WEB_URL: `https://staging.${domain}`,
    ADMIN_URL: `https://admin-staging.${domain}`,
    SMOKE_ENV: "staging",
  },
});
process.exit(smoke.status ?? 1);
