import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * Text that ends in "…" loses words. Only a name a person typed (a property name, a place they picked) may be cut;
 * labels, prices, room details and picked values wrap and are always shown in full, at any width, language or text
 * size (Srini's #302 review). This fails on a new `numberOfLines` outside the list below; an entry that no longer
 * matches a line fails too, so the list stays short. Each entry: file, the text on that line, and why.
 */
const ALLOWED: { file: string; line: string; why: string }[] = [
  {
    file: "app/(tabs)/listing/[slug].tsx",
    line: "numberOfLines={1} style={{ flex: 1 }}",
    why: "the property name in the listing's top bar; shown in full below the photos",
  },
  {
    file: "src/ListingCard.tsx",
    line: "numberOfLines={lines}",
    why: "the property name on a card (one line when it fits, else up to two); the card opens it in full",
  },
  {
    file: "src/DistanceFrom.tsx",
    line: "numberOfLines={1}",
    why: "the place the person picked; a tap opens the sheet that shows it in full",
  },
  {
    file: "src/PropertyLine.tsx",
    line: "numberOfLines={1}",
    why: "the property name (typed by its owner); the switcher sheet shows it in full",
  },
  {
    file: "src/TodayFilter.tsx",
    line: 'numberOfLines={current === "all" ? undefined : 1}',
    why: 'a property name only; "All properties" is never cut',
  },
  {
    file: "src/TabIcon.tsx",
    line: "numberOfLines={1}",
    why: "tab labels shrink to fit (never below 13px, 14 te/hi); checked in full down to 320 at the largest text",
  },
  {
    file: "src/FilterChip.tsx",
    line: "numberOfLines={wrap ? undefined : 1}",
    why: "a chip in a sideways-scrolling row has unlimited width, so one line is never cut; wrap mode elsewhere",
  },
  { file: "src/ui.tsx", line: "numberOfLines,", why: "Txt passes the prop through" },
  { file: "src/ui.tsx", line: "numberOfLines?: number;", why: "Txt's prop type" },
  { file: "src/ui.tsx", line: "numberOfLines={numberOfLines}", why: "Txt passes the prop through" },
];

const ROOT = join(__dirname, "..");
const files: string[] = [];
const walk = (dir: string) => {
  for (const f of readdirSync(dir)) {
    const p = join(dir, f);
    if (statSync(p).isDirectory()) walk(p);
    else if (p.endsWith(".tsx")) files.push(p);
  }
};
walk(join(ROOT, "app"));
walk(join(ROOT, "src"));

const hits = files.flatMap((p) =>
  readFileSync(p, "utf8")
    .split("\n")
    .map((text, i) => ({
      file: relative(ROOT, p).replaceAll("\\", "/"),
      line: i + 1,
      text: text.trim(),
    }))
    .filter(
      (h) => /\bnumberOfLines\b/.test(h.text) && !h.text.startsWith("/") && !h.text.startsWith("*"),
    ),
);
const allowed = (h: { file: string; text: string }) =>
  ALLOWED.some((a) => a.file === h.file && h.text.includes(a.line));

describe("text is never cut", () => {
  it("numberOfLines only on names people typed (and the reviewed list)", () => {
    expect(hits.filter((h) => !allowed(h)).map((h) => `${h.file}:${h.line} ${h.text}`)).toEqual([]);
  });
  it("every allowed entry still matches a line", () => {
    const stale = ALLOWED.filter(
      (a) => !hits.some((h) => h.file === a.file && h.text.includes(a.line)),
    );
    expect(stale.map((a) => `${a.file} ${a.line}`)).toEqual([]);
  });
});
