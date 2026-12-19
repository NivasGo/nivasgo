// Expo config plugin for the Google Play build (scripts/android-release.mjs). It lives in the config so that
// `expo prebuild --clean` keeps it.
//
// 1. Release signing: a `release` signing config that reads the upload key from environment variables at Gradle
//    time (NIVASGO_UPLOAD_STORE_FILE, NIVASGO_UPLOAD_STORE_PASSWORD, NIVASGO_UPLOAD_KEY_ALIAS,
//    NIVASGO_UPLOAD_KEY_PASSWORD). The script sets them from an untracked properties file for its own Gradle
//    run only. Without them the release build is signed with the debug key (never uploaded anywhere).
// 2. Plain HTTP (NIVASGO_ALLOW_CLEARTEXT=1): only the script's `--api=local` build against the local stack sets
//    it; store builds never do.
const { withAppBuildGradle, withAndroidManifest } = require("expo/config-plugins");

const SIGNING = `
        release {
            def ksPath = System.getenv('NIVASGO_UPLOAD_STORE_FILE')
            if (ksPath) {
                storeFile file(ksPath)
                storePassword System.getenv('NIVASGO_UPLOAD_STORE_PASSWORD')
                keyAlias System.getenv('NIVASGO_UPLOAD_KEY_ALIAS')
                keyPassword System.getenv('NIVASGO_UPLOAD_KEY_PASSWORD')
            }
        }`;

function withReleaseSigning(config) {
  return withAppBuildGradle(config, (c) => {
    let g = c.modResults.contents;
    if (g.includes("NIVASGO_UPLOAD_STORE_FILE")) return c;
    g = g.replace(/signingConfigs \{/, `signingConfigs {${SIGNING}`);
    // The release build type: the upload key when set, else the debug key (as the template does).
    g = g.replace(
      /(buildTypes \{[\s\S]*?release \{[\s\S]*?)signingConfig signingConfigs\.debug/,
      "$1signingConfig System.getenv('NIVASGO_UPLOAD_STORE_FILE') ? signingConfigs.release : signingConfigs.debug",
    );
    if (!g.includes("signingConfigs.release"))
      throw new Error("android-release plugin: the release signingConfig was not applied");
    c.modResults.contents = g;
    return c;
  });
}

function withCleartext(config) {
  return withAndroidManifest(config, (c) => {
    if (process.env.NIVASGO_ALLOW_CLEARTEXT === "1") {
      const app = c.modResults.manifest.application?.[0];
      if (app) app.$["android:usesCleartextTraffic"] = "true";
    }
    return c;
  });
}

module.exports = (config) => withCleartext(withReleaseSigning(config));
