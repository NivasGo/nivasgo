// https://docs.expo.dev/guides/using-eslint/
const { defineConfig } = require("eslint/config");
const expoConfig = require("eslint-config-expo/flat");

module.exports = defineConfig([
  expoConfig,
  { ignores: ["dist/*", ".expo/*"] },
  {
    // Maestro runScript files (.maestro/scripts): Maestro's http and output, and the flows' env variables.
    files: [".maestro/scripts/**/*.js"],
    languageOptions: {
      globals: {
        http: "readonly",
        output: "writable",
        PHONE: "readonly",
        API_URL: "readonly",
        MAILPIT_URL: "readonly",
        SHOT_PREFIX: "readonly",
        DEMO_PASSWORD: "readonly",
      },
    },
  },
]);
