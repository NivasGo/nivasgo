#!/usr/bin/env node
// Screenshots in the repo come only from seed demo accounts (fake names, emails, numbers); shots from the
// real QA accounts stay private (Srini, 2026-12-18; the repo is public). This OCRs images anywhere in the repo and
// fails on a real QA address ("srinivas3350"), a Gmail address, or an Indian mobile number outside the fictional
// +91 9000xxxxxx range (same matcher as check-test-numbers.mjs). It also refuses images in private folders
// (private/, _private/, scratchpad/), which .gitignore keeps out unless someone forces them in.
//
//   node scripts/ci/check-doc-images.mjs              every image added or changed in ANY commit of the PR (or of the
//                                                      pushed merge), so an image added and later deleted still fails
//   node scripts/ci/check-doc-images.mjs --staged     the images staged for the next commit (.githooks/pre-commit)
//   node scripts/ci/check-doc-images.mjs --all        every image in the repo
//   node scripts/ci/check-doc-images.mjs --self-test  prove the text rules catch planted values
//
// Needs tesseract and python3 with Pillow (CI: apt-get install tesseract-ocr python3-pil). Without a local
// tesseract it runs them in Docker (image nivasgo-ocr, built once from scripts/ci/ocr.Dockerfile). PNGs taller than
// tesseract's 32767 px limit are cut into slices first. Findings are printed masked.
import { execFileSync } from "node:child_process";
import { mkdtempSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { fileURLToPath, pathToFileURL } from "node:url";
import { findBadNumbers } from "./check-test-numbers.mjs";

const IMAGE = /\.(png|jpe?g|webp|gif)$/i;
const PRIVATE = /(^|\/)(_?private|scratchpad)\//i;
const WORDS = [
  [/srinivas\s?3350/i, "a real QA account address (srinivas3350)"],
  [/@\s?gmail\s?\.\s?c(om|orn)/i, "a Gmail address"],
];
const OCR_IMAGE = "nivasgo-ocr";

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
  const paths = ["docs/qa/private/a.png", "x/_private/b.jpg", "scratchpad/c.webp"];
  const leaked = paths.filter((p) => !PRIVATE.test(p));
  if (
    missed.length ||
    flagged.length ||
    leaked.length ||
    PRIVATE.test("docs/qa/2026-12-19-x/a.png")
  ) {
    console.error("check-doc-images self-test FAILED", { missed, flagged, leaked });
    process.exit(1);
  }
  console.log(
    `check-doc-images self-test: ${planted.length} planted caught, ${fine.length} fine passed, private paths refused`,
  );
}

function git(...args) {
  return execFileSync("git", args, { encoding: "utf8", maxBuffer: 256 * 1024 * 1024 });
}

/** Images to OCR (one per distinct blob) and every image path in a private folder (checked per path). */
function imagesToCheck() {
  const seen = new Map();
  const privates = [];
  const add = (label, path, oid) => {
    if (!IMAGE.test(path)) return;
    if (PRIVATE.test(path)) privates.push(`${label} ${path}`);
    else if (!seen.has(oid)) seen.set(oid, { label, path, oid });
  };
  if (process.argv.includes("--staged")) {
    // "<mode> <oid> <stage>\t<path>" for every staged path that was added or changed
    const changed = new Set(
      git("diff", "--cached", "--name-only", "-z", "--diff-filter=AM").split("\0").filter(Boolean),
    );
    for (const line of git("ls-files", "-s", "-z").split("\0")) {
      const [meta, path] = line.split("\t");
      if (path && changed.has(path)) add("staged", path, meta.split(" ")[1]);
    }
  } else if (process.argv.includes("--all")) {
    for (const line of git("ls-files", "-s", "-z").split("\0")) {
      const [meta, path] = line.split("\t");
      if (path) add("HEAD", path, meta.split(" ")[1]);
    }
  } else {
    const range = process.env.GITHUB_BASE_REF
      ? `origin/${process.env.GITHUB_BASE_REF}..HEAD`
      : "HEAD^1..HEAD";
    // Every non-merge commit in the range, not just the net diff: a pushed commit is public even if a later
    // commit deletes the file again.
    for (const sha of git("rev-list", "--no-merges", range).split("\n").filter(Boolean)) {
      const out = git(
        "diff-tree",
        "--root",
        "--no-commit-id",
        "-r",
        "-z",
        "--diff-filter=AM",
        sha,
      ).split("\0");
      // raw format: ":<mode> <mode> <oid> <oid> <status>" then the path
      for (let i = 0; i + 1 < out.length; i += 2) {
        const oid = out[i].split(" ")[3];
        if (oid) add(sha.slice(0, 8), out[i + 1], oid);
      }
    }
  }
  return { images: [...seen.values()], privates };
}

let docker = null; // decided on first use: false = local tesseract, true = Docker image
function tool(cmd, args, dir) {
  if (docker === null) {
    try {
      execFileSync("tesseract", ["--version"], { stdio: "ignore" });
      docker = false;
    } catch {
      docker = true;
      try {
        execFileSync("docker", ["image", "inspect", OCR_IMAGE], { stdio: "ignore" });
      } catch {
        const here = dirname(fileURLToPath(import.meta.url));
        console.error(
          `check-doc-images: no local tesseract; building the ${OCR_IMAGE} Docker image once…`,
        );
        try {
          execFileSync(
            "docker",
            ["build", "-q", "-t", OCR_IMAGE, "-f", join(here, "ocr.Dockerfile"), here],
            {
              stdio: ["ignore", "ignore", "inherit"],
            },
          );
        } catch {
          console.error(
            "check-doc-images: cannot OCR (no tesseract, Docker not running). Start Docker Desktop and commit again.",
          );
          process.exit(1);
        }
      }
    }
  }
  const opts = {
    encoding: "utf8",
    stdio: ["ignore", "pipe", "ignore"],
    maxBuffer: 32 * 1024 * 1024,
  };
  if (!docker) return execFileSync(cmd, args, opts);
  const mapped = args.map((a) =>
    a.startsWith(dir) ? "/w" + a.slice(dir.length).replaceAll("\\", "/") : a,
  );
  return execFileSync(
    "docker",
    ["run", "--rm", "--network=none", "-v", `${dir}:/w`, OCR_IMAGE, cmd, ...mapped],
    opts,
  );
}

const tesseract = (file, dir) => tool("tesseract", [file, "stdout", "--psm", "11"], dir);

/** OCR text of an image file inside dir; a PNG taller than 30000 px is cut into 20000 px slices. */
export function ocr(file, dir) {
  const head = readFileSync(file).subarray(0, 24);
  const isPng = head.subarray(1, 4).toString() === "PNG";
  if (!isPng || head.readUInt32BE(20) <= 30000) return tesseract(file, dir);
  const parts = mkdtempSync(join(dir, "parts-"));
  const slice =
    "import sys\nfrom PIL import Image\nim = Image.open(sys.argv[1])\n" +
    "for i, y in enumerate(range(0, im.height, 20000)):\n" +
    "    im.crop((0, y, im.width, min(y + 20000, im.height))).save(f'{sys.argv[2]}/part-{i:03d}.png')";
  tool("python3", ["-c", slice, file, parts], dir);
  return readdirSync(parts)
    .sort()
    .map((p) => tesseract(join(parts, p), dir))
    .join("\n");
}

function main() {
  const { images, privates } = imagesToCheck();
  for (const where of privates) {
    console.error(`${where}: is in a private folder (private/, _private/, scratchpad/)`);
  }
  let bad = privates.length;
  const dir = mkdtempSync(join(tmpdir(), "doc-ocr-"));
  try {
    for (const [n, { label, path, oid }] of images.entries()) {
      const file = join(dir, `img-${n}${path.match(IMAGE)[0]}`);
      writeFileSync(
        file,
        execFileSync("git", ["cat-file", "blob", oid], { maxBuffer: 256 * 1024 * 1024 }),
      );
      for (const why of new Set(findings(ocr(file, dir)))) {
        console.error(`${label} ${path}: shows ${why}`);
        bad++;
      }
    }
  } finally {
    rmSync(dir, { recursive: true, force: true });
  }
  if (bad) {
    console.error(
      `${bad} finding(s). Repo screenshots use seed demo accounts only; keep real-account shots in the private scratchpad folder.`,
    );
    process.exit(1);
  }
  console.log(`check-doc-images: ${images.length} image(s) checked, no real addresses or numbers`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? "").href) {
  if (process.argv.includes("--self-test")) selfTest();
  else main();
}
