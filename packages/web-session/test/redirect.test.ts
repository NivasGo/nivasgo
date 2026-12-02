import { describe, expect, it } from "vitest";
import { safeRedirectPath } from "../src/redirect";

describe("safe redirect after login", () => {
  it("keeps paths on this site", () => {
    expect(safeRedirectPath("/owner")).toBe("/owner");
    expect(safeRedirectPath("/listing/abc?x=1#rooms")).toBe("/listing/abc?x=1#rooms");
  });

  it("refuses anything that could leave the site", () => {
    const bad = [
      "https://evil.com",
      "//evil.com",
      "/\\evil.com",
      "/\\/evil.com",
      "\\\\evil.com",
      "/ /evil.com",
      "/\t/evil.com",
      "/\n/evil.com",
      "/\u0000/evil.com",
      "javascript:alert(1)",
      "evil.com",
      "",
      undefined,
      null,
    ];
    for (const next of bad) {
      expect(safeRedirectPath(next), JSON.stringify(next)).toBeUndefined();
    }
  });
});
