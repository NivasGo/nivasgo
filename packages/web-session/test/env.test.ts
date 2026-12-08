import { describe, expect, it } from "vitest";
import { envProblems } from "../src/env";

const good = {
  APP_ENV: "production",
  ORIGIN_CHECK: "off",
  TRUSTED_PROXY_CIDRS: "172.30.0.0/24",
  API_URL: "http://api:8000",
  SITE_URL: "https://nivasgo.com",
  S3_PUBLIC_ENDPOINT_URL: "https://s3.ap-south-2.amazonaws.com",
  MEDIA_CDN_URL: "https://media.nivasgo.com",
};

describe("web and admin environment", () => {
  it("accepts a complete production environment", () => {
    expect(envProblems("web", good)).toEqual([]);
  });

  it("refuses an unknown APP_ENV; unset is a development server", () => {
    expect(envProblems("web", {})).toEqual([]);
    expect(envProblems("web", { APP_ENV: "prod" })).toHaveLength(1);
  });

  it("names every missing setting in staging and production", () => {
    const problems = envProblems("admin", {
      APP_ENV: "staging",
      ORIGIN_CHECK: "off",
      TRUSTED_PROXY_CIDRS: "10.0.0.0/8",
    });
    expect(problems.join(" ")).toMatch(/API_URL.*SITE_URL.*S3_PUBLIC_ENDPOINT_URL.*MEDIA_CDN_URL/);
  });

  it("wants https for the site and storage, and secure cookies", () => {
    expect(envProblems("web", { ...good, SITE_URL: "http://nivasgo.com" })).toHaveLength(1);
    expect(envProblems("web", { ...good, COOKIE_SECURE: "false" })).toHaveLength(1);
  });

  it("is lenient in development", () => {
    expect(envProblems("web", { APP_ENV: "development" })).toEqual([]);
  });
});
