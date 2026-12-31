import { readdirSync, readFileSync, statSync } from "node:fs";
import { join, relative } from "node:path";
import { describe, expect, it } from "vitest";
import { FIXED_SIZE_EXCEPTIONS } from "./fixed-size-exceptions";

/**
 * Every screen and component takes its text, padding, gaps, control heights and image sizes from useType /
 * useMetrics / makeStyles (or the room it has), so the app scales from a 320dp phone to a tablet. This fails on a
 * new hard-coded number in a style or a size prop. Borders, radii, icon strokes and the 44dp touch target
 * (tokens.touchTarget) may stay fixed and are not checked. A reviewed exception goes in fixed-size-exceptions.ts
 * with its reason; one that no longer matches a line fails too, so the list stays short.
 */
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

const STYLE_PROPS =
  "fontSize|lineHeight|letterSpacing|padding|paddingHorizontal|paddingVertical|paddingTop|paddingBottom|paddingLeft|paddingRight|paddingStart|paddingEnd|margin|marginHorizontal|marginVertical|marginTop|marginBottom|marginLeft|marginRight|marginStart|marginEnd|gap|rowGap|columnGap|width|height|minWidth|minHeight|maxWidth|maxHeight|top|bottom|left|right|start|end|flexBasis";
const RULES: { name: string; re: RegExp }[] = [
  // A style key with a number other than 0: `padding: 16`, `{ gap: 8 }`, `minHeight: 88`.
  { name: "fixed style number", re: new RegExp(`\\b(${STYLE_PROPS})\\s*:\\s*-?(?!0\\b)\\d`) },
  // A size prop with a number: `size={20}`, `height={22}`.
  { name: "fixed size prop", re: /\b(size|width|height|iconSize)=\{\s*-?(?!0\b)\d/ },
  // The static, width-blind font(): use useType() or <Txt>.
  { name: "static font()", re: /(?<![\w.])font\(\s*locale/ },
  // A style size straight from a fixed token (`padding: tokens.layout.grid * 2`): use m.sp() / m.tx() around it.
  {
    name: "fixed token size",
    re: new RegExp(`\\b(${STYLE_PROPS})\\s*:\\s*-?tokens\\.(layout\\.grid|space|control)`),
  },
  // A fixed page gutter: use useMetrics().pad / .gutter.
  { name: "fixed gutter", re: /tokens\.layout\.gutterMobile/ },
];

type Hit = { file: string; line: number; text: string; rule: string };
const hits: Hit[] = [];
for (const f of files) {
  const rel = relative(ROOT, f);
  readFileSync(f, "utf8")
    .split("\n")
    .forEach((text, i) => {
      if (/^\s*(\/\/|\*|\/\*)/.test(text)) return;
      for (const r of RULES)
        if (r.re.test(text)) hits.push({ file: rel, line: i + 1, text: text.trim(), rule: r.name });
    });
}
const excepted = (h: Hit) =>
  FIXED_SIZE_EXCEPTIONS.some((e) => e.file === h.file && h.text.includes(e.match));

describe("no hard-coded sizes in apps/mobile", () => {
  it("every style and size prop scales with the screen (or is a reviewed exception)", () => {
    const bad = hits
      .filter((h) => !excepted(h))
      .map((h) => `${h.file}:${h.line} ${h.rule}: ${h.text}`);
    expect(bad).toEqual([]);
  });

  it("every exception still matches a line and has a reason", () => {
    for (const e of FIXED_SIZE_EXCEPTIONS) {
      expect(e.reason.length, `${e.file} ${e.match}`).toBeGreaterThan(10);
      expect(
        hits.some((h) => h.file === e.file && h.text.includes(e.match)),
        `stale exception: ${e.file} "${e.match}"`,
      ).toBe(true);
    }
  });
});
