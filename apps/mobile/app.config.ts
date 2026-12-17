import type { ConfigContext, ExpoConfig } from "expo/config";
import tokens from "@nivasgo/ui-tokens/tokens.json";

/**
 * Build-time config on top of app.json (docs/adr/0024). Values come from the environment: EAS build
 * profiles (eas.json) select an EAS environment whose variables are set on expo.dev; locally from
 * apps/mobile/.env. Nothing secret is read here (EXPO_PUBLIC_* values are visible in the app).
 *
 * - APP_VARIANT: development | preview | production. Non-production builds get their own app id and name so
 *   they can sit next to the store app.
 * - EXPO_PUBLIC_WEB_URL: the web domain. App links (Android) and universal links (iOS) are declared for it,
 *   so https links in SMS, WhatsApp and email open the app; the web serves the matching
 *   /.well-known/assetlinks.json and apple-app-site-association.
 * - EAS_PROJECT_ID: needed for Expo push tokens.
 *
 * Backups (#15 review): Android auto-backup is off, and AsyncStorage (where the encrypted offline queue
 * lives) is excluded from iCloud backup. The queue's key is in the keychain/keystore "this device only", so
 * even a copy of the ciphertext cannot be opened on another phone.
 */
export default ({ config }: ConfigContext): ExpoConfig => {
  const variant = process.env.APP_VARIANT ?? "development";
  const production = variant === "production";
  const suffix = production ? "" : `.${variant}`;
  const webUrl = process.env.EXPO_PUBLIC_WEB_URL ?? "";
  const webHost = /^https:\/\/([^/]+)/.exec(webUrl)?.[1] ?? null; // app links only for an https domain
  // Not /payment: the in-app checkout must stay in the browser; its return page links back (nivasgo://).
  const linkPaths = [
    "/listing",
    "/pg",
    "/bookings",
    "/owner",
    "/reviews",
    "/account",
    "/pay/",
    "/i/",
  ];

  return {
    ...config,
    name: production ? "NivasGo" : `NivasGo (${variant})`,
    slug: config.slug ?? "nivasgo",
    ios: {
      ...config.ios,
      bundleIdentifier: `in.nivasgo.app${suffix}`,
      ...(webHost ? { associatedDomains: [`applinks:${webHost}`] } : {}),
      infoPlist: {
        ...config.ios?.infoPlist,
        NSCameraUsageDescription:
          "NivasGo uses the camera for the weekly CCTV check photo and for move-in documents.",
        NSPhotoLibraryUsageDescription:
          "NivasGo uses your photos for the weekly CCTV check and move-in documents.",
        RCTAsyncStorageExcludeFromBackup: true,
      },
    },
    android: {
      ...config.android,
      package: `in.nivasgo.app${suffix}`,
      allowBackup: false,
      ...(webHost
        ? {
            intentFilters: [
              {
                action: "VIEW",
                autoVerify: true,
                data: linkPaths.map((p) => ({ scheme: "https", host: webHost, pathPrefix: p })),
                category: ["BROWSABLE", "DEFAULT"],
              },
            ],
          }
        : {}),
    },
    plugins: [
      ...(config.plugins ?? []),
      ["expo-notifications", { color: tokens.color.ink, defaultChannel: "default" }],
      [
        "expo-image-picker",
        {
          cameraPermission:
            "NivasGo uses the camera for the weekly CCTV check photo and for move-in documents.",
          photosPermission: "NivasGo uses your photos for the weekly CCTV check.",
          microphonePermission: false,
        },
      ],
      // "Distance from: Use my location" (search): asked only when tapped, while the app is open, never in the
      // background. The position stays on the phone (src/DistanceFrom.tsx).
      [
        "expo-location",
        {
          locationWhenInUsePermission:
            "NivasGo uses your location only to find the area nearest you. It stays on your phone.",
          isAndroidBackgroundLocationEnabled: false,
          isIosBackgroundLocationEnabled: false,
        },
      ],
      "expo-dev-client",
    ],
    extra: {
      ...config.extra,
      variant,
      eas: { projectId: process.env.EAS_PROJECT_ID },
    },
  };
};
