#!/usr/bin/env node
// Fails on colours, font sizes or font families written outside the design tokens
// (packages/ui-tokens/src/tokens.json) in apps/web, apps/admin and apps/mobile.
//
//   node scripts/ci/check-design-tokens.mjs              check the apps
//   node scripts/ci/check-design-tokens.mjs --self-test  prove each rule catches a planted case
//
// Lengths in Tailwind classes are rem (px only for border/ring/outline widths).
// Allowed: Tailwind token classes (bg-ink, text-small, type-h2), var(--color-*) / var(--font-*) /
// var(--text-*), and the tokens object (color.ink, tokens.type.body) in TypeScript. There is no
// "ignore" comment: a new colour or size is a new token.
import { execFileSync } from "node:child_process";
import { readFileSync } from "node:fs";

const RULES = [
  {
    id: "hex-colour",
    why: "a hex colour: use a colour token",
    re: /(?<![\w&/])#(?:[0-9a-fA-F]{8}|[0-9a-fA-F]{6}|[0-9a-fA-F]{3,4})(?![\w-])/g,
  },
  {
    id: "rgb-colour",
    why: "an rgb()/hsl() colour: use a colour token",
    re: /(?<![a-zA-Z])(?:rgba?|hsla?)\(\s*\d/g,
  },
  {
    id: "named-colour",
    why: "a named colour: use a colour token",
    re: /\b(?:color|backgroundColor|borderColor|fill|stroke|tintColor)\s*[:=]\s*\{?\s*["'](?:white|black|red|green|blue|gray|grey|orange|yellow)["']/g,
  },
  {
    id: "arbitrary-colour",
    why: "an arbitrary Tailwind colour: use a colour token class",
    re: /\b(?:text|bg|border(?:-[trblxy])?|ring|fill|stroke|outline|decoration|from|via|to)-\[(?:#|rgb|hsl|color:)/g,
  },
  {
    id: "font-size",
    why: "a font size: use a type token (text-body, type-h2, tokens.type.*)",
    re: /\btext-\[(?:length:|(?:\d|calc|clamp|min|max))|font-size\s*:(?!\s*var\(--)[^;}]+|\bfontSize\s*(?::|=\{?["\x27`]?)\s*["\x27`]?\d/g,
  },
  {
    id: "default-text-size",
    why: "a Tailwind default text size (text-sm, text-lg, ...): there are none here, use a type token (text-small, text-body, type-h2)",
    re: /(?<![\w-])(?:[a-z]+:)*text-(?:xs|sm|base|lg|xl|[2-9]xl)(?![\w-])/g,
  },
  {
    id: "px-length",
    why: "a px length in a Tailwind class: use rem (zoom and OS text size must work); px only for borders",
    re: /(?<![\w-])(?!(?:[a-z]+:)*(?:border|ring|outline|shadow|divide)(?![a-z]))(?:[a-z]+:)*[a-z][a-z0-9-]*-\[[^\]\s"'`]*\dpx/g,
  },
  {
    id: "font-family",
    why: "a font family: use font-heading / font-body or the mobile font() helper",
    re: /\bfont-\[|font-family\s*:(?!\s*var\(--font-)[^;}]+|\bfontFamily\s*:\s*["'`]/g,
  },
];

const SKIP = [
  /\/node_modules\//,
  /\/\.next\//,
  /next-env\.d\.ts$/,
  /\/generated\//,
  /\.test\.tsx?$/,
];
const EXT = /\.(tsx?|jsx?|mjs|css)$/;

function scan(name, text) {
  const hits = [];
  const lines = text.split("\n");
  lines.forEach((line, i) => {
    for (const rule of RULES) {
      rule.re.lastIndex = 0;
      const m = rule.re.exec(line);
      if (m)
        hits.push({ file: name, line: i + 1, rule: rule.id, why: rule.why, text: m[0].trim() });
    }
  });
  return hits;
}

function selfTest() {
  const planted = {
    "hex-colour": 'const teal = "#0F5C55";',
    "rgb-colour": '<div className="shadow-[0_2px_8px_rgba(27,31,36,0.12)]">',
    "named-colour": '<Icon color="white" />',
    "arbitrary-colour": '<p className="text-[#C9D2DD]">',
    "font-size": '<h1 className="text-[22px] font-semibold">',
    "default-text-size": '<p className="text-sm text-ink-muted">',
    "px-length": '<div className="md:h-[560px] max-w-[640px]">',
    "font-family": "font-family: Inter, sans-serif;",
  };
  const extra = {
    "font-size": [
      "fontSize: 15,",
      "  font-size: 14px;",
      '<text fontSize="14">',
      '<p className="text-[length:clamp(0.8rem,3.9cqi,0.95rem)]">',
      '<p className="md:text-[1.2rem]">',
      'style={{ fontSize: "14px" }}',
    ],
    "default-text-size": ['<p className="md:text-lg">', '<p className="hover:text-2xl">'],
    "font-family": ['fontFamily: "Inter_400Regular",', '<p className="font-[Sora]">'],
    "px-length": [
      '<dialog className="w-[min(360px,100vw)]">',
      '<div className="grid-cols-[1fr_380px]">',
    ],
  };
  const clean = [
    '<p className="bg-ink text-small text-ink-muted type-h2">',
    "font-family: var(--font-body);",
    "font-size: var(--text-body);",
    "style={{ color: color.ink, fontSize: tokens.type.body.size }}",
    'href="#reviews"',
    "&#8377;",
    '<p className="text-small text-body text-label type-h1 text-ink text-surface">',
    '<div className="border-l-[3px] ring-[3px] border-[1.5px] max-w-[40rem]">',
  ];
  let ok = true;
  for (const [rule, sample] of Object.entries(planted)) {
    for (const s of [sample, ...(extra[rule] ?? [])]) {
      if (!scan("canary", s).some((h) => h.rule === rule)) {
        console.error(`self-test: rule ${rule} missed: ${s}`);
        ok = false;
      }
    }
  }
  for (const s of clean) {
    const hits = scan("clean", s);
    if (hits.length) {
      console.error(`self-test: false positive (${hits[0].rule}) on: ${s}`);
      ok = false;
    }
  }
  console.log(ok ? "design-tokens self-test: every rule catches its canary" : "self-test FAILED");
  return ok;
}

if (process.argv.includes("--self-test")) process.exit(selfTest() ? 0 : 1);

const files = execFileSync("git", ["ls-files", "apps/web", "apps/admin", "apps/mobile"], {
  encoding: "utf8",
})
  .split("\n")
  .filter((f) => EXT.test(f) && !SKIP.some((r) => r.test(f)));

const hits = files.flatMap((f) => scan(f, readFileSync(f, "utf8")));
for (const h of hits) console.error(`${h.file}:${h.line}  ${h.text}  <- ${h.why}`);
if (hits.length) {
  console.error(`\n${hits.length} value(s) outside the design tokens (packages/ui-tokens).`);
  process.exit(1);
}
console.log(`design tokens: ${files.length} files, no colours, sizes or fonts outside the tokens`);
