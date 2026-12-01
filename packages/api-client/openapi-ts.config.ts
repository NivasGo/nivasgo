import { defineConfig } from "@hey-api/openapi-ts";

// Input is the spec committed by the API (pnpm gen:api writes it). Output is committed too, and
// CI fails if regenerating produces a diff.
export default defineConfig({
  input: "../../apps/api/openapi.json",
  output: "src/gen",
  plugins: ["@hey-api/typescript", "@hey-api/sdk", "@hey-api/client-fetch"],
});
