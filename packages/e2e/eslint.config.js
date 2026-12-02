import base from "@nivasgo/config/eslint/base";

// Playwright's local HTML report and traces are generated (and git-ignored); never lint them.
export default [{ ignores: ["playwright-report/**", "test-results/**"] }, ...base];
