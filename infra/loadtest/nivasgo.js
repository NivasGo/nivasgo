// k6 load test for NivasGo (docs/performance/load-test.md). Public search, a listing page and the login
// code request, at the launch target: 200 req/s on search with p95 < 300 ms, on the staging size in
// infra/terraform (2 API tasks of 1 vCPU / 2 GB, RDS db.t4g.medium).
//
//   docker run --rm -i -e BASE_URL=https://api.staging.example -e PROFILE=target \
//     grafana/k6:1.8.2 run - < infra/loadtest/nivasgo.js
//
// PROFILE: "target" (the launch target, ~6.5 min), "smoke" (a few requests, for CI or a quick check),
// "local" (a laptop-sized run against `pnpm dev`). Never point it at production.
// Login: staging must run with OTP_REQUEST_PER_IP_HOURLY raised for the test (one load generator IP)
// and the simulated SMS adapter, so no real SMS is sent to the random numbers below.
import http from "k6/http";
import { check } from "k6";
import { Rate } from "k6/metrics";

const BASE = (__ENV.BASE_URL || "http://localhost:8000").replace(/\/$/, "");
const PROFILE = __ENV.PROFILE || "smoke";
const CITY = __ENV.CITY || "hyderabad";

const RATES = {
  target: { search: 200, listing: 60, login: 10, duration: "5m", ramp: "1m" },
  local: { search: 30, listing: 10, login: 2, duration: "1m", ramp: "15s" },
  smoke: { search: 2, listing: 1, login: 1, duration: "10s", ramp: "1s" },
}[PROFILE];

if (!RATES) throw new Error(`Unknown PROFILE ${PROFILE}`);
// Only staging or a local stack: anything else needs FORCE=1 (and never production).
if (!/staging|localhost|127\.0\.0\.1|host\.docker\.internal/.test(BASE) && __ENV.FORCE !== "1") {
  throw new Error(`Refusing to load-test ${BASE}: only staging or local (FORCE=1 to override)`);
}

function scenario(rate, exec) {
  return {
    executor: "ramping-arrival-rate",
    exec,
    startRate: 1,
    timeUnit: "1s",
    preAllocatedVUs: Math.max(10, rate * 2),
    maxVUs: Math.max(20, rate * 4),
    stages: [
      { target: rate, duration: RATES.ramp },
      { target: rate, duration: RATES.duration },
      { target: 0, duration: "10s" },
    ],
  };
}

export const options = {
  scenarios: {
    search: scenario(RATES.search, "search"),
    listing: scenario(RATES.listing, "listing"),
    login: scenario(RATES.login, "login"),
  },
  thresholds: {
    // The launch target.
    "http_req_duration{scenario:search}": ["p(95)<300"],
    "http_req_failed{scenario:search}": ["rate<0.01"],
    "http_req_duration{scenario:listing}": ["p(95)<300"],
    "http_req_failed{scenario:listing}": ["rate<0.01"],
    // A login code request writes rows and queues a message: allowed to be slower.
    "http_req_duration{scenario:login}": ["p(95)<500"],
    unexpected_status: ["rate<0.01"],
  },
  summaryTrendStats: ["avg", "med", "p(90)", "p(95)", "p(99)", "max"],
};

const unexpected = new Rate("unexpected_status");

const LOCALITIES = (__ENV.LOCALITIES || "gachibowli,madhapur,kukatpally,ameerpet,kondapur").split(
  ",",
);
const SORTS = ["relevance", "rent", "updated", "rating"];

export function setup() {
  const r = http.get(`${BASE}/v1/public/listings?city=${CITY}&limit=50`);
  const slugs = r.status === 200 ? (r.json("items") || []).map((x) => x.slug).filter(Boolean) : [];
  if (!slugs.length)
    throw new Error(`No listings at ${BASE} (status ${r.status}); seed the target first`);
  return { slugs };
}

function pick(list) {
  return list[Math.floor(Math.random() * list.length)];
}

export function search() {
  const params = [`city=${CITY}`, `sort=${pick(SORTS)}`, "limit=20"];
  if (Math.random() < 0.6) params.push(`locality=${pick(LOCALITIES)}`);
  if (Math.random() < 0.3) params.push(`gender=${pick(["girls", "boys", "coed"])}`);
  if (Math.random() < 0.3) params.push(`rent_max_paise=${pick([800000, 1200000, 1500000])}`);
  const r = http.get(`${BASE}/v1/public/listings?${params.join("&")}`, {
    tags: { name: "search" },
  });
  unexpected.add(!check(r, { "search 200": (x) => x.status === 200 }));
}

export function listing(data) {
  const r = http.get(`${BASE}/v1/public/listings/${pick(data.slugs)}`, {
    tags: { name: "listing" },
  });
  unexpected.add(!check(r, { "listing 200": (x) => x.status === 200 }));
}

export function login() {
  // Random numbers: staging uses the simulated SMS adapter, so nothing is really sent.
  const phone = `+9170000${String(Math.floor(Math.random() * 100000)).padStart(5, "0")}`;
  const r = http.post(`${BASE}/v1/auth/otp/request`, JSON.stringify({ phone, language: "en" }), {
    headers: { "Content-Type": "application/json" },
    tags: { name: "login" },
  });
  // 202: code queued. 429: a rate limit worked as designed (counted separately, not as an error).
  unexpected.add(!check(r, { "login 202/429": (x) => x.status === 202 || x.status === 429 }));
}
