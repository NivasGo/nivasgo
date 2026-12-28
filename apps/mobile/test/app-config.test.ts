import { describe, expect, it } from "vitest";
import appConfig from "../app.config";

/** iOS permission texts: one per permission, the same in Info.plist and in the plugins that write the same key. */
describe("iOS permission texts", () => {
  const cfg = appConfig({ config: { name: "NivasGo", slug: "nivasgo" } } as Parameters<
    typeof appConfig
  >[0]);
  const plist = cfg.ios?.infoPlist ?? {};
  const plugin = (name: string) =>
    (cfg.plugins ?? []).find(
      (p): p is [string, Record<string, unknown>] => Array.isArray(p) && p[0] === name,
    )?.[1] ?? {};

  it("uses the same text in Info.plist and the plugins", () => {
    expect(plugin("expo-image-picker").cameraPermission).toBe(plist.NSCameraUsageDescription);
    expect(plugin("expo-image-picker").photosPermission).toBe(plist.NSPhotoLibraryUsageDescription);
    expect(plugin("expo-location").locationWhenInUsePermission).toBe(
      plist.NSLocationWhenInUseUsageDescription,
    );
  });

  it("names every use", () => {
    expect(plist.NSCameraUsageDescription).toMatch(/CCTV/);
    expect(plist.NSCameraUsageDescription).toMatch(/receipt/);
    expect(plist.NSPhotoLibraryUsageDescription).toMatch(/property photos/);
    expect(plist.NSPhotoLibraryUsageDescription).toMatch(/consent form/);
    expect(plist.NSPhotoLibraryUsageDescription).toMatch(/complaint/);
  });
});
