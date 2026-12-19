import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import { tokens } from "../src";

// Emails are built by the API (Python, in its own Docker image) and need inline colours, so
// apps/api/app/notifications/email_layout.py repeats the few it uses. They must stay the tokens.
const layout = readFileSync(
  new URL("../../../apps/api/app/notifications/email_layout.py", import.meta.url),
  "utf8",
);
const constant = (name: string) => new RegExp(`^${name} = "(#[0-9A-F]{6})"`, "m").exec(layout)?.[1];

describe("email colours", () => {
  it.each([
    ["INK", "ink"],
    ["INK_MUTED", "ink-muted"],
    ["LINE", "line"],
    ["SURFACE", "surface"],
    ["SURFACE_SUBTLE", "surface-subtle"],
    ["BRAND", "accent-text"],
  ] as const)("%s is the %s token", (name, token) => {
    expect(constant(name)).toBe(tokens.color[token]);
  });
});
