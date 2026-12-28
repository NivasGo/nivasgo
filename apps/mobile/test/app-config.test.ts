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

describe("iOS App Transport Security", () => {
  const ats = (variant: string, api: string) => {
    const before = { v: process.env.APP_VARIANT, a: process.env.EXPO_PUBLIC_API_URL };
    process.env.APP_VARIANT = variant;
    process.env.EXPO_PUBLIC_API_URL = api;
    try {
      return appConfig({ config: { name: "NivasGo", slug: "nivasgo" } } as Parameters<
        typeof appConfig
      >[0]).ios?.infoPlist?.NSAppTransportSecurity;
    } finally {
      for (const [k, v] of [
        ["APP_VARIANT", before.v],
        ["EXPO_PUBLIC_API_URL", before.a],
      ] as const) {
        if (v === undefined) delete process.env[k];
        else process.env[k] = v;
      }
    }
  };
  const local = { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: true };
  const httpsOnly = { NSAllowsArbitraryLoads: false, NSAllowsLocalNetworking: false };

  it("allows local networking in development builds", () => {
    expect(ats("development", "http://localhost:8200")).toEqual(local);
    expect(ats("development", "https://qa.nivasgo.com/api")).toEqual(local);
  });

  it("allows it in a preview build only with a localhost API", () => {
    expect(ats("preview", "http://localhost:8200")).toEqual(local);
    expect(ats("preview", "http://127.0.0.1:8200/")).toEqual(local);
    for (const api of [
      "https://qa.nivasgo.com/api",
      "http://localhost.evil.com",
      "http://192.168.1.20:8200",
    ]) {
      expect(ats("preview", api)).toEqual(httpsOnly);
    }
  });

  it("never allows it in production", () => {
    expect(ats("production", "https://nivasgo.com/api")).toEqual(httpsOnly);
    expect(ats("production", "http://localhost:8200")).toEqual(httpsOnly);
  });
});

describe("dev client (iOS simulator)", () => {
  const build = (variant: string) => {
    const before = process.env.APP_VARIANT;
    process.env.APP_VARIANT = variant;
    try {
      return appConfig({ config: { name: "NivasGo", slug: "nivasgo" } } as Parameters<
        typeof appConfig
      >[0]);
    } finally {
      if (before === undefined) delete process.env.APP_VARIANT;
      else process.env.APP_VARIANT = before;
    }
  };
  const devClient = (cfg: ReturnType<typeof build>) =>
    (cfg.plugins ?? []).find((p) => (Array.isArray(p) ? p[0] : p) === "expo-dev-client");

  it("opens Metro on iOS and hides the floating developer button in preview builds", () => {
    const cfg = build("preview");
    expect(devClient(cfg)).toEqual([
      "expo-dev-client",
      { ios: { defaultLaunchURL: "http://localhost:8091" } },
    ]);
    expect(cfg.ios?.infoPlist?.EXDevMenuShowFloatingActionButton).toBe(false);
  });

  it("leaves both out of production", () => {
    const cfg = build("production");
    expect(devClient(cfg)).toBeUndefined();
    expect(cfg.ios?.infoPlist).not.toHaveProperty("EXDevMenuShowFloatingActionButton");
    expect(cfg.ios?.infoPlist).not.toHaveProperty("EXDevMenuIsOnboardingFinished");
  });
});
