import { readdirSync, readFileSync, statSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { apiHeaders } from "../src/config";

const SECRET = "s".repeat(48);

describe("apiHeaders: our server-side calls pass the API's origin check (apps/api/app/origin.py)", () => {
  it("adds X-Origin-Auth when ORIGIN_SHARED_SECRET is set, and keeps the other headers", () => {
    expect(apiHeaders({ Authorization: "Bearer t" }, { ORIGIN_SHARED_SECRET: SECRET })).toEqual({
      "x-origin-auth": SECRET,
      Authorization: "Bearer t",
    });
  });

  it("adds nothing locally (no secret)", () => {
    expect(apiHeaders({}, {})).toEqual({});
    expect(apiHeaders({ "X-Forwarded-For": "203.0.113.9" }, {})).toEqual({
      "X-Forwarded-For": "203.0.113.9",
    });
  });
});

/** Every file in the Next apps that calls the API by its URL also uses apiHeaders (no call without it). */
describe("no server-side API call without the origin header", () => {
  const root = join(__dirname, "..", "..", "..");
  const files: string[] = [];
  const walk = (dir: string) => {
    for (const name of readdirSync(dir)) {
      const p = join(dir, name);
      if (statSync(p).isDirectory()) walk(p);
      else if (/\.(ts|tsx)$/.test(name)) files.push(p);
    }
  };
  for (const dir of ["apps/web/src", "apps/admin/src", "packages/web-session/src"])
    walk(join(root, dir));

  it("finds the call sites", () => {
    expect(files.length).toBeGreaterThan(50);
  });

  it.each(files)("%s", (file) => {
    const text = readFileSync(file, "utf-8");
    const calls =
      text.match(/createApiClient\(apiUrl\(\)[^;]*|fetch\(`\$\{apiUrl\(\)\}[^;]*/g) ?? [];
    for (const call of calls) expect(call, file).toContain("apiHeaders(");
    // Raw fetches of a URL built from apiUrl() elsewhere in the file (owner exports) must use it too.
    if (/= `\$\{apiUrl\(\)\}/.test(text) && /fetch\(url/.test(text)) {
      expect(text).toContain("apiHeaders(");
    }
  });
});
