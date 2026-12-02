# Load test

Script: `infra/loadtest/nivasgo.js` (k6 1.8.2, run from the `grafana/k6:1.8.2` image; nothing to install).

## Launch target

| Flow                                             | Rate          | Target                        |
| ------------------------------------------------ | ------------- | ----------------------------- |
| Public search (`GET /v1/public/listings`)        | **200 req/s** | **p95 < 300 ms**, errors < 1% |
| Listing page (`GET /v1/public/listings/{slug}`)  | 60 req/s      | p95 < 300 ms, errors < 1%     |
| Login code request (`POST /v1/auth/otp/request`) | 10 req/s      | p95 < 500 ms; 202 or 429 only |

Measured on the **staging size** in `infra/terraform` (2 API tasks of 1 vCPU / 2 GB, RDS db.t4g.medium),
1 minute ramp + 5 minutes steady. The search mix varies locality (60%), gender (30%), maximum rent (30%) and
sort order, the way the search page does. The thresholds fail the run (non-zero exit) if missed.

## How to run

```bash
# Staging (raise OTP_REQUEST_PER_IP_HOURLY for the run: one load generator IP; simulated SMS adapter)
docker run --rm -i -e BASE_URL=https://<staging api host> -e PROFILE=target \
  grafana/k6:1.8.2 run - < infra/loadtest/nivasgo.js

# Local baseline against `pnpm dev`
MSYS_NO_PATHCONV=1 docker run --rm -i -e BASE_URL=http://host.docker.internal:8000 -e PROFILE=local \
  -e LOCALITIES=gachibowli,madhapur,ameerpet grafana/k6:1.8.2 run - < infra/loadtest/nivasgo.js
```

The script refuses any host that is not staging or local (`FORCE=1` to override). Never run it against
production. The Cloudflare rate-limit rules apply in front of staging: run from an allow-listed IP or
lift the search rule for the test window, and say so in the results.

## Results

| Date       | Where                                                                            | Profile                          | Search p95 | Listing p95 | Login p95 | Errors                                                                                                                              | Result                                   |
| ---------- | -------------------------------------------------------------------------------- | -------------------------------- | ---------- | ----------- | --------- | ----------------------------------------------------------------------------------------------------------------------------------- | ---------------------------------------- |
| 2026-12-02 | Laptop, `pnpm dev` stack (1 uvicorn worker with --reload, seed data: 9,672 rows) | local (30 / 10 / 2 req/s, 1 min) | 31 ms      | 30 ms       | 18 ms     | search 0%, listing 0%; login 3 of 152 connections closed by the dev server (keep-alive race under --reload, no server error logged) | thresholds passed except the login check |
| pending    | Staging (Terraform not applied yet)                                              | target                           |            |             |           |                                                                                                                                     | to run after staging exists              |

The local run is a baseline only: it shows the queries are cheap (p99 47 ms on search) but says nothing
about 200 req/s. The staging run is the launch gate. If it misses the target: check the RDS
Performance Insights top SQL for the search query, then scale API tasks before the database.
