# Local development on Windows 11

All commands are PowerShell, run from the repo root unless noted.

## 1. One-time setup

| Tool           | Version | Install / upgrade                                                                                |
| -------------- | ------- | ------------------------------------------------------------------------------------------------ |
| Docker Desktop | current | Settings → General → **Use the WSL 2 based engine** (required)                                   |
| Node.js        | 24 LTS  | `winget install OpenJS.NodeJS.LTS` (check: `node --version`)                                     |
| pnpm           | 12.25.1 | `corepack enable; corepack prepare pnpm@12.25.1 --activate` or `npm install -g pnpm@12.25.1`     |
| uv (optional)  | 0.13.10 | `winget install astral-sh.uv` — only to run Python **outside** Docker; not needed for `pnpm dev` |
| Git            | current | `git config --global core.autocrlf false` (the repo's `.gitattributes` enforces LF)              |

Python is not needed on the host: the API, worker, tests and seed run in Docker.
Without a global pnpm, `npx pnpm@12.25.1 <command>` works too.

```powershell
pnpm install
pnpm dev
```

`pnpm dev` builds the API image (first time ~1–2 min), starts Postgres+PostGIS, API, worker,
Mailpit and MinIO, waits until they are healthy, seeds demo data on first run, then starts the web
(http://localhost:3100) and admin (http://localhost:3101) apps. Both pages show **API connected**.
Ctrl+C stops web/admin; Docker keeps running until `pnpm dev:down`.

## 2. Ports

| Service            | URL / port                                                  | Override                                     |
| ------------------ | ----------------------------------------------------------- | -------------------------------------------- |
| Web                | http://localhost:3100                                       | `apps/web/package.json`                      |
| Admin              | http://localhost:3101                                       | `apps/admin/package.json`                    |
| API (+ /docs)      | http://localhost:8000                                       | `NIVASGO_API_PORT`                           |
| Postgres           | localhost:5442 (postgres/postgres, db `nivasgo`)            | `NIVASGO_DB_PORT`                            |
| MinIO S3 / console | 9100 / http://localhost:9101 (nivasgo / nivasgo-dev-secret) | `NIVASGO_S3_PORT`, `NIVASGO_S3_CONSOLE_PORT` |
| Mailpit UI / SMTP  | http://localhost:8125 / 1125                                | `NIVASGO_MAIL_UI_PORT`, `NIVASGO_SMTP_PORT`  |
| Expo (Metro)       | 8091                                                        | `apps/mobile/package.json`                   |

The defaults avoid 5432/3000/9000/1025/8081 so NivasGo runs next to other projects. To override,
create `infra/.env` (git-ignored) with e.g. `NIVASGO_DB_PORT=5450`.

## 3. Hot reload and the OneDrive folder

The repo lives under OneDrive\Documents. Two consequences:

- **File watching:** file-change events from a Windows (and OneDrive) folder do not reach containers
  through the WSL2 bind mount. The API therefore runs with `WATCHFILES_FORCE_POLLING=true`
  (set in `infra/docker-compose.yml`); uvicorn picks up edits within ~1 s. If reload still misses
  changes, `docker compose -f infra/docker-compose.yml restart api`.
- **Sync load:** OneDrive syncs `node_modules`, `.next` and `.turbo` (tens of thousands of files).
  Right-click the `nivasgo` folder → **Always keep on this device** so files are never cloud-only
  placeholders (placeholders break builds), and pause syncing during large installs if it gets slow.

The dev containers run as root so they can write to the Windows bind mount (`openapi.json`,
caches). The production image runs as an unprivileged user.

## 4. Mobile with Expo Go

1. Install **Expo Go** (SDK 58) on your phone; phone and PC on the same Wi-Fi.
2. Find your PC's LAN IP: `ipconfig` → "IPv4 Address" of the Wi-Fi adapter (e.g. 192.168.1.20).
3. `Copy-Item apps/mobile/.env.example apps/mobile/.env` and set
   `EXPO_PUBLIC_API_URL=http://192.168.1.20:8000`.
4. Allow the API and Metro through Windows Firewall (admin PowerShell, private networks only):
   ```powershell
   New-NetFirewallRule -DisplayName "NivasGo dev (API, Metro)" -Direction Inbound -Protocol TCP `
     -LocalPort 8000,8091 -Action Allow -Profile Private
   ```
5. `pnpm dev` (for the API), then in a second terminal `pnpm dev:mobile` and scan the QR code.
   The login screen shows **API connected · v0.2.0**. Log in with a demo number (section 5); the
   refresh token is kept in the phone's secure storage, so the app stays logged in after a restart.

Android emulator: use `http://10.0.2.2:8000`. Presigned photo URLs point at `localhost:9100`, which
a phone cannot reach; set `S3_PUBLIC_ENDPOINT_URL` to the LAN IP in `apps/api/.env` when photo
uploads from the phone are built.

Two things that bite on Windows:

- **Start Expo from a terminal whose path starts with `C:` (capital).** Some VS Code terminals start
  in `c:\Users\…`; Metro then fails with "Unable to resolve `c:\C:\…\app\(tabs)\_layout.tsx`".
  Run `cd C:\Users\<you>\OneDrive\Documents\nivasgo` first.
- **Photos on the phone** come from `MEDIA_PUBLIC_BASE_URL` (default `http://localhost:9100/…`),
  which on a phone means the phone itself. Set it to your PC's LAN IP in `apps/api/.env`
  (`MEDIA_PUBLIC_BASE_URL=http://192.168.x.x:9100/nivasgo-media`) and restart the API.

### Push, app links and the CCTV camera: a development build (ADR 0024)

Expo Go can't receive pushes on Android, and doesn't open `https://` links. For those, build the
development client once (needs an expo.dev account; EAS builds are a paid plan beyond the free quota). Pushes are
Firebase Cloud Messaging: the build needs `google-services.json` and the API `FCM_CREDENTIALS_JSON` (docs/runbooks/android-release.md,
"Push notifications"); locally `PUSH_ADAPTER=log` simulates them:

```powershell
cd apps/mobile
npx eas-cli login
npx eas-cli build --profile development --platform android   # installs as "NivasGo (development)"
pnpm dev:mobile                                                # then open the dev build, not Expo Go
```

Then check on the phone:

1. **Owner mode.** Log in as the demo owner → Account → **Owner mode**. You should see Today, Requests,
   Beds, Pending rent and More.
2. **Offline queue.**
   1. Turn on aeroplane mode.
   2. Pending rent → **Record a payment** (Cash). It says "saved on this phone"; More → **Waiting to send**
      lists it.
   3. Turn the network back on. It sends by itself, once (check the resident's statement).
3. **Push.**
   1. Today → **Get alerts on this phone**.
   2. Request a visit from the web as a tenant. The owner's phone gets a push; tapping it opens Requests.
   3. Log out. The next request sends no push.
4. **Links.** `adb shell am start -a android.intent.action.VIEW -d "nivasgo://bookings"` opens Bookings &
   visits.

## 5. Logging in and trying the flows

Nothing is sent to real phones or inboxes. Emails (verify links, reset links) go to **Mailpit**:
http://localhost:8125. In development any SMS/WhatsApp message is copied there too. The worker log shows
metadata only, never codes or links.

Everyone logs in with **email + password** (docs/adr/0036). Mobile login and SMS codes are off
(`MOBILE_LOGIN_ENABLED=false`); set `NIVASGO_MOBILE_LOGIN=true` before `pnpm dev` to try them. The demo accounts'
password is generated once into the main checkout's git-ignored `.local/demo-password.txt` (by
`scripts/demo-password.mjs`, used by `pnpm dev` and the e2e runner) and never printed. The seed prints the demo
emails (all fictional):

| Email                      | Who                         | Try                                                      |
| -------------------------- | --------------------------- | -------------------------------------------------------- |
| demo9000010001@example.com | Owner, Sri Sai Hostels      | Web http://localhost:3100/login → /owner, upload a photo |
| demo9000019998@example.com | Warden, Sri Sai Hostels     | Web /owner (can upload, cannot manage the team)          |
| demo9000019997@example.com | Tenant                      | Web or mobile                                            |
| demo9000019999@example.com | Demo Admin (platform_admin) | Admin http://localhost:3101 → password → TOTP            |

- **Web:** enter the email and the demo password. A new sign-up gets a verify link in Mailpit.
- **Admin:** the first login asks you to enrol TOTP: scan the QR with any authenticator app (Google
  Authenticator, Microsoft Authenticator, 1Password, Aegis…), enter its code, and save the recovery
  codes. Later logins ask for the authenticator code. 30 minutes idle = logged out.
- **Photo flow:** as an owner on /owner, choose a property, add a JPEG/PNG photo → it is uploaded
  straight to MinIO, GPS/EXIF stripped and converted to WebP, and shows **Waiting for review** with a
  private preview. In the admin dashboard approve it → it is copied to the public media bucket and the
  owner sees **Approved** (served from `http://localhost:9100/nivasgo-media/p/<id>.webp`).
- **Email:** `docker compose -f infra/docker-compose.yml exec api python -m scripts.notify_test --email you@example.com`
- Start over (also resets the demo admin's TOTP): `pnpm --filter @nivasgo/api seed:reset`.

## 6. Browser smoke tests (Playwright) and the manual phone check

`packages/e2e` drives the web and admin apps in Chromium against the running stack. CI runs the
same tests on every PR, split into three parallel shards (`playwright test --shard=i/3`), each on its own fresh
stack; the required check "E2E smoke (Playwright on the Docker stack)" passes only when all three did, and merges
their screenshots into the one `ci-screenshots` artifact. A failed shard uploads `ci-playwright-report-shard-<i>`.

What else CI runs, and when:

| Check                                                                       | When                                                                                                                                                                                                                                                 |
| --------------------------------------------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| "CI" (API, web, mobile lint, generated code, images, security, stacks, E2E) | Every PR and every push to `main`                                                                                                                                                                                                                    |
| "Mobile on a device" (Maestro on an Android emulator)                       | PRs that can change the app (anything except web/admin, `packages/web-session`, `packages/e2e`, `apps/api/tests`, docs and `*.md`: `scripts/ci/maestro-needed.sh`); nightly on `main`; release tags `v*`; by hand. Details: `mobile-device-tests.md` |

Caches: the API image's Docker layers (GitHub Actions cache, scope `api-dev`), Playwright's Chromium, Gradle
(dependencies and build cache), the Android NDK/CMake, and the built test APK (reused when the app's sources, its
packages and the lockfile are unchanged). `main` does not require a branch to be up to date before merging, so a
merge to `main` doesn't restart the other PRs' runs; each PR's run tests the PR merged onto `main` as it was
when the run started, and `main`'s own run after the merge tests the result.

```powershell
pnpm dev                                              # in one terminal: stack + web + admin
pnpm --filter @nivasgo/e2e exec playwright install chromium   # once (~150 MB, per-user cache)
pnpm e2e                                              # in another terminal
```

What it checks:

- **Web:** a new tenant signs up by email (verify link read from Mailpit's API); the seeded owner logs in
  with email + password and lands on /owner with properties and loaded photos; logout clears the session.
- **Admin:** a fresh platform admin logs in with email + password, enrols TOTP (codes generated in the test with
  otplib), saves 10 recovery codes and reaches the dashboard.
- **Cookies:** `ng_*` on web are httpOnly, Secure, SameSite=Lax; `nga_*` on admin are httpOnly,
  Secure, SameSite=Strict, and are not sent to the web app.

Notes:

- The tests open admin at **http://127.0.0.1:3101** and web at **http://localhost:3100**. Browsers
  scope cookies by host, not port, so on one host the admin cookies would reach the web app; separate
  hosts reproduce the separate production domains. (`allowedDevOrigins` in the admin config lets
  `next dev` serve 127.0.0.1.)
- Each run clears `rate_limit_events` in the **local** database and creates one "E2E Admin" user
  (audit-logged) via `scripts.bootstrap`. Setup refuses to run unless the API is on localhost.
  `seed:reset` removes the extra users.

**Manual, on a phone (not automated):** the mobile app. Start `pnpm dev` and `pnpm dev:mobile`, open
it in Expo Go (section 4), log in with +91 90000 19997 (code from Mailpit), close and reopen the app
(still logged in: refresh token in SecureStore), then log out. Do this before merging anything that
changes `apps/mobile` login or `packages/web-session`/auth endpoints.

## 7. Everyday commands

```powershell
pnpm test                                   # API tests in Docker + package tests
pnpm lint; pnpm typecheck; pnpm build
pnpm gen:api                                # after changing API routes/models; commit the diff
pnpm --filter @nivasgo/api seed:reset       # fresh demo data (prints the demo phone numbers)
docker compose -f infra/docker-compose.yml logs -f api worker
docker compose -f infra/docker-compose.yml exec db psql -U postgres -d nivasgo
pnpm dev:down                               # stop; add -v to also wipe data:
docker compose -f infra/docker-compose.yml down -v
```

## 8. Troubleshooting

| Symptom                                                     | Fix                                                                                                               |
| ----------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------- |
| `Docker is not reachable`                                   | Start Docker Desktop; check WSL2 engine is enabled.                                                               |
| `Bind for 0.0.0.0:<port> failed: port is already allocated` | Another project uses the port: set `NIVASGO_*_PORT` in `infra/.env`.                                              |
| Web shows **API not reachable**                             | `docker compose -f infra/docker-compose.yml ps`; `logs api`. Web reads `API_URL` (default http://localhost:8000). |
| Shell scripts fail with `\r` errors                         | A file got CRLF endings: `git add --renormalize .` (`.gitattributes` enforces LF).                                |
| Expo Go cannot connect                                      | Wrong LAN IP, phone on another network, or firewall rule missing (section 4).                                     |
| No OTP in Mailpit                                           | `docker compose -f infra/docker-compose.yml logs worker`; codes are mirrored only with `APP_ENV=development`.     |
| `429 rate_limited` while testing login                      | 3 codes per 15 min per phone. Wait, or `pnpm --filter @nivasgo/api seed:reset`.                                   |
| `seed: data already present`                                | Expected; use `seed:reset` to start over.                                                                         |
| API 500 `TemplateMissing` after pulling (e.g. move-in code) | New message templates: `docker compose -f infra/docker-compose.yml exec api python -m scripts.sync_templates`.    |
| PDF export 500 `cannot load library 'libgobject-2.0-0'`     | The API image predates WeasyPrint: `docker compose -f infra/docker-compose.yml up -d --build api worker`.         |

## 9. What differs from production, and why

Local dev (`pnpm dev`) and CI run the production code paths wherever that is safe. These are the exceptions.
Production and staging refuse to start with any of the local settings (`check_startup_settings` in the API,
`originConfigProblems` in web/admin).

| Area                                    | Local dev and CI                                                                                              | Production                                                                 | Why it differs                                                                                                                                                                                                                                        |
| --------------------------------------- | ------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Origin check (web, admin; API with #85) | Off (`ORIGIN_SHARED_SECRET` empty)                                                                            | On: without Cloudflare's `X-Origin-Auth` → 403 (health checks excepted)    | Nothing adds the header locally, and a browser can't. The `ci-railway` CI job turns it on with a throwaway secret and checks the 403s and the smoke test.                                                                                             |
| Visitor IP for per-IP limits (#61)      | Not forwarded: the API keys every request by the web server's address, so all local visitors share one bucket | `CF-Connecting-IP`, believed only on requests that carry the origin header | Nothing sits in front of Next locally, and Next keeps a visitor's own `X-Forwarded-For`, so no address in it can be trusted. Forwarding it would let a visitor choose their rate-limit key. Per-phone and per-account limits are the same everywhere. |
| SMS, WhatsApp, email, push              | Simulated adapters; OTP codes and messages land in Mailpit                                                    | MSG91/Gupshup (DLT), WhatsApp Cloud API, SES, Expo                         | No paid providers locally or in tests.                                                                                                                                                                                                                |
| Payments                                | Simulated gateway (signed simulated webhooks)                                                                 | Razorpay or Cashfree split settlement                                      | Same reason; staging may use it only with `ALLOW_SIMULATED_PAYMENTS=true`.                                                                                                                                                                            |
| Files                                   | MinIO; buckets created on start                                                                               | Cloudflare R2; `S3_AUTO_CREATE_BUCKET=false`                               | Same S3 API and the same private/media split.                                                                                                                                                                                                         |
| Bot test on public forms                | Cloudflare Turnstile's always-pass test keys                                                                  | The real Turnstile secret                                                  | The test keys never fail, so e2e can submit the forms.                                                                                                                                                                                                |
| Authenticator (TOTP) for platform roles | Can be switched off for hand-verification (`TOTP_REQUIRED=false`, #37; admin shows "Authenticator off (QA)")  | Always on                                                                  | Walking every admin screen by hand. `$env:NIVASGO_LOCAL_TOTP_REQUIRED = "true"` walks the TOTP path locally.                                                                                                                                          |
| Cookies                                 | `Secure` cookies on `http://localhost` (browsers allow it there)                                              | `Secure`, `httpOnly`, HTTPS only                                           | `COOKIE_SECURE=false` only for plain-http setups other than localhost.                                                                                                                                                                                |
| Demo data                               | `pnpm dev` seeds demo owners, residents and `is_demo` photos                                                  | No demo data; `is_demo` photos are refused by the app and the database     | So the flows can be tried on a fresh stack.                                                                                                                                                                                                           |
