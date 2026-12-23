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
 * - GOOGLE_SERVICES_FILE: path of Firebase's google-services.json (never committed; scripts/android-release.mjs
 *   supplies it from .local/). Without it the app builds and runs, with push notifications off.
 *
 * Backups (#15 review): Android auto-backup is off, and AsyncStorage (where the encrypted offline queue
 * lives) is excluded from iCloud backup. The queue's key is in the keychain/keystore "this device only", so
 * even a copy of the ciphertext cannot be opened on another phone.
 */
const BLOCKED_PERMISSIONS = [
  "android.permission.SYSTEM_ALERT_WINDOW",
  "android.permission.READ_EXTERNAL_STORAGE",
  "android.permission.WRITE_EXTERNAL_STORAGE",
  "android.permission.RECORD_AUDIO",
  "android.permission.USE_BIOMETRIC",
  "android.permission.USE_FINGERPRINT",
  "android.permission.RECEIVE_BOOT_COMPLETED",
  "android.permission.READ_APP_BADGE",
  "com.google.android.finsky.permission.BIND_GET_INSTALL_REFERRER_SERVICE",
  "com.anddoes.launcher.permission.UPDATE_COUNT",
  "com.android.launcher.permission.INSTALL_SHORTCUT",
  "com.android.launcher.permission.UNINSTALL_SHORTCUT",
  "com.android.launcher.permission.READ_SETTINGS",
  "com.android.launcher.permission.WRITE_SETTINGS",
  "com.htc.launcher.permission.READ_SETTINGS",
  "com.htc.launcher.permission.UPDATE_SHORTCUT",
  "com.huawei.android.launcher.permission.CHANGE_BADGE",
  "com.huawei.android.launcher.permission.READ_SETTINGS",
  "com.huawei.android.launcher.permission.WRITE_SETTINGS",
  "com.majeur.launcher.permission.UPDATE_BADGE",
  "com.oppo.launcher.permission.READ_SETTINGS",
  "com.oppo.launcher.permission.WRITE_SETTINGS",
  "com.sec.android.provider.badge.permission.READ",
  "com.sec.android.provider.badge.permission.WRITE",
  "com.sonyericsson.home.permission.BROADCAST_BADGE",
  "com.sonymobile.home.permission.PROVIDER_INSERT_BADGE",
  "me.everything.badger.permission.BADGE_COUNT_READ",
  "me.everything.badger.permission.BADGE_COUNT_WRITE",
];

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
    "/reset-password",
  ];

  return {
    ...config,
    name: production ? "NivasGo" : `NivasGo (${variant})`,
    slug: config.slug ?? "nivasgo",
    ios: {
      ...config.ios,
      bundleIdentifier: `com.nivasgo.app${suffix}`,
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
      package: `com.nivasgo.app${suffix}`,
      allowBackup: false,
      ...(process.env.GOOGLE_SERVICES_FILE
        ? { googleServicesFile: process.env.GOOGLE_SERVICES_FILE }
        : {}),
      // Only what the app uses stays (store/android/PERMISSIONS.md): the rest comes from libraries we pull in
      // (storage and overlay from the template, biometrics from secure-store, launcher badges from notifications).
      blockedPermissions: BLOCKED_PERMISSIONS,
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
      [
        "expo-notifications",
        {
          // White mark on transparent (the status bar draws it in this colour), from packages/ui-tokens/brand.
          icon: "./assets/notification-icon.png",
          color: tokens.color.ink,
          defaultChannel: "default",
        },
      ],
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
      // The developer menu and launcher stay out of the store app.
      ...(production ? [] : ["expo-dev-client"]),
      "./plugins/android-release",
    ],
    extra: {
      ...config.extra,
      variant,
      eas: { projectId: process.env.EAS_PROJECT_ID },
    },
  };
};
