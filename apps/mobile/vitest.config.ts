import { defineConfig } from "vitest/config";

// Unit tests for the app's pure modules (no React Native imports): deep links, the offline queue.
export default defineConfig({ test: { include: ["test/**/*.test.ts"], environment: "node" } });
