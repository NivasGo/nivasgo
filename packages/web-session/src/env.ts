/**
 * The web and admin servers' environment, checked once at start (instrumentation.ts): a server that is
 * misconfigured refuses to start and says why, instead of failing on the first visitor. The API has the same
 * for itself in apps/api/app/config.py. Every variable is listed in deploy/.env.example.
 * No Next imports: tests and instrumentation share it.
 */
import { originConfigProblems } from "./visitor-ip";

type Env = Record<string, string | undefined>;
const APP_ENVS = ["development", "test", "staging", "production"];

function isUrl(value: string | undefined, https: boolean): boolean {
  try {
    const url = new URL(value ?? "");
    return https
      ? url.protocol === "https:"
      : url.protocol === "http:" || url.protocol === "https:";
  } catch {
    return false;
  }
}

/** Problems that stop a server from starting; empty when the environment is fine. */
export function envProblems(app: "web" | "admin", env: Env = process.env): string[] {
  // Unset means a plain development server (next dev, tests); a wrong value is a typo that must not pass.
  const appEnv = env.APP_ENV ?? "development";
  if (!APP_ENVS.includes(appEnv)) return [`APP_ENV must be one of ${APP_ENVS.join(", ")}`];
  const problems = [...originConfigProblems(env)];
  if (appEnv !== "staging" && appEnv !== "production") return problems;
  if (!isUrl(env.API_URL, false))
    problems.push("API_URL must be the API's address (http://api:8000)");
  if (!isUrl(env.SITE_URL, true))
    problems.push(`SITE_URL must be the https:// address of the ${app} app`);
  if (!isUrl(env.S3_PUBLIC_ENDPOINT_URL, true))
    problems.push("S3_PUBLIC_ENDPOINT_URL must be an https:// address");
  if (!isUrl(env.MEDIA_CDN_URL ?? env.MEDIA_PUBLIC_BASE_URL, true)) {
    problems.push("MEDIA_CDN_URL must be an https:// address");
  }
  if (env.COOKIE_SECURE === "false")
    problems.push("COOKIE_SECURE=false is not allowed outside development");
  return problems;
}
