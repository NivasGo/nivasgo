// Shared ESLint flat config for TypeScript packages.
import js from "@eslint/js";
import prettier from "eslint-config-prettier";
import globals from "globals";
import tseslint from "typescript-eslint";

export default tseslint.config(
  { ignores: ["dist/**", "src/gen/**", "src/generated/**", "**/*.d.ts"] },
  js.configs.recommended,
  ...tseslint.configs.recommended,
  {
    files: ["scripts/**", "test/**", "**/*.mjs", "**/*.config.*"],
    languageOptions: { globals: globals.node },
  },
  prettier,
);
