import { readFileSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";

/**
 * One refresh token, one rotation at a time (src/session.tsx). The launch restore once called the refresh endpoint
 * on its own, beside the shared rotation: a screen opened by a link at launch (an owner's request link with the app
 * closed) started a second rotation of the same token, the API refused it as reuse, and the phone was logged out
 * (seen on an iPhone SE, Release build, #302). session.tsx is React Native code, so this reads its source.
 */
const src = readFileSync(join(__dirname, "..", "src", "session.tsx"), "utf8");
const body = (name: string) => {
  const start = src.indexOf(`const ${name} = useCallback(`);
  expect(start, `${name} not found`).toBeGreaterThan(-1);
  return src.slice(start, src.indexOf("}, [", start));
};

describe("session refresh", () => {
  it("calls the refresh endpoint in one place: the shared rotation", () => {
    expect(src.match(/\brefresh\(\{/g)?.length).toBe(1);
    expect(body("refreshAccess")).toMatch(/\brefresh\(\{/);
    expect(body("refreshAccess")).toMatch(/if \(!refreshing\.current\)/);
  });

  it("restores the session at launch through the shared rotation", () => {
    const effect = src.slice(
      src.indexOf(
        "useEffect(() => {\n    (async () => {\n      if (await SecureStore.getItemAsync(REFRESH_KEY))",
      ),
    );
    expect(effect.slice(0, 600)).toMatch(/await refreshAccess\(\)/);
  });
});
