# Verify NivasGo by hand on the laptop (30–45 minutes)

Before any cloud deploy, click through the product on the Railway-shaped local stack
(`infra/docker-compose.railway.yml`, docs/PLAYBOOK.md rules 6, 18 and 35). Tick each line; if a step does not
show what it says, stop and note the step number.

## Before you start

- `pnpm local:up` builds, migrates, loads demo data, waits for every service (10-minute limit) and prints the
  URLs and logins. If something does not come up it stops and shows that service's last 50 log lines.
- Photos are served from `http://localhost:9200` so they keep working when the PC's IP changes. To try the
  site or the app on a phone on the same Wi-Fi, start with `pnpm local:up --phone` (uses this PC's LAN
  address for photo URLs) or `$env:NIVASGO_LOCAL_PUBLIC_HOST = "192.168.x.x"; pnpm local:up`. The Android
  emulator needs neither: `adb reverse tcp:8200 tcp:8200; adb reverse tcp:9200 tcp:9200` and
  `EXPO_PUBLIC_API_URL=http://localhost:8200`.
- Demo logins are in `.local/nivasgo-logins.txt` (outside git). Every code (email, SMS, WhatsApp) shows up in
  **Mailpit** (http://localhost:8225): email codes in their own message, SMS/WhatsApp copies in `dev-inbox`.
- The authenticator (TOTP) is **off** on this stack: admins, support, finance and police log in with the
  mobile code alone, and the admin console shows **Authenticator off (QA)**. To walk the authenticator path,
  start with `$env:NIVASGO_LOCAL_TOTP_REQUIRED = "true"; pnpm local:up` (any app works: Google
  Authenticator, Microsoft Authenticator, 1Password). Production refuses to start with it off.
- New people you create below: use made-up mobile numbers such as 9000020001, 9000020002.
- Payments use the simulated gateway: its page has **Pay** and **Fail** buttons. No real money moves.
- Time-based flows (reminders, escalations, expiries) use the **test clock** (`TEST_CLOCK` is on here and on QA,
  refused in production). Move it ahead, run the job once, and put it back. Never edit dates in the database or
  turn triggers off for this:
  `docker exec nivasgo-local-api-1 python -m jobs.test_clock advance 7`, then
  `... python -m jobs.test_clock run upi_refund_followups`, then `... reset`. Stored times stay real; only
  decisions made "now" move.
- When done: `pnpm local:down` (keeps the data; `--wipe` deletes it). It also prunes Docker's build cache and
  prints Docker's disk use.

## Tenant (web, http://localhost:3200) — about 10 minutes

| #   | Do                                                                                                                             | You should see                                                                                                                                                   |
| --- | ------------------------------------------------------------------------------------------------------------------------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| T1  | Without logging in, search "Gachibowli".                                                                                       | Listings with photos, rent "per bed / month", **Available** beds, locality only (no address, no map pin).                                                        |
| T2  | Open a listing, **Schedule visit**, pick a time, enter a new mobile (9000020001).                                              | A code request; the code in Mailpit (`dev-inbox`); after entering it, the visit is **Requested**.                                                                |
| T3  | Log out, **Sign up** with 9000020002: your name and mobile (email and password optional), terms, **Send code**, then the code. | The form asks for your name first, so there is no "Finish creating your account" step; after the code you are logged in, with **Bookings & visits** in the menu. |
| T4  | On a listing, **Request to book**: room type, move-in date, consent.                                                           | Status **Requested**; no address yet.                                                                                                                            |
| T5  | (After O4 below) open **Bookings & visits**, pay the **Booking amount**.                                                       | The simulated gateway page; after **Pay**: **Confirmed (paid)**, the address and the owner's contact appear.                                                     |
| T6  | Try **Fail** on another booking's payment.                                                                                     | The payment failed, nothing is charged, and you can pay again.                                                                                                   |
| T7  | Log in as the demo tenant (+919000019997), **Reviews**, write a review for the past stay.                                      | It waits for moderation; after A4 it shows on the listing with your first name only.                                                                             |

## Owner (web, http://localhost:3200/owner) — about 15 minutes

| #   | Do                                                                                       | You should see                                                                                                                                                                                           |
| --- | ---------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| O1  | **List your PG** with a new mobile (9000020003): name, email, password, verify the code. | A verification email in Mailpit; after the link, the owner console.                                                                                                                                      |
| O2  | Add a PG: name, locality, gender policy, address.                                        | The PG in the switcher. Its dashboard says why it is not in search yet (e.g. beds not confirmed, with **Beds are up to date**); it joins search once it has rooms, confirmed beds and an approved photo. |
| O3  | **Rooms**: add a 2-sharing and a 3-sharing room.                                         | Beds A/B and A/B/C, all **Available**; the bed map matches.                                                                                                                                              |
| O4  | Log in as the demo owner (+919000010001), **Requests**: accept T4's booking, pick a bed. | **Accepted (bed held)**; the bed shows **Held for booking**; the tenant gets a message (Mailpit).                                                                                                        |
| O5  | **Move-in** the paid booking's tenant (resident details, the consent code).              | The code arrives in Mailpit; after it, the bed is **Occupied** and the resident is in **Residents**.                                                                                                     |
| O6  | **Payments**: record a cash rent payment for that resident.                              | **Pending rent** goes down by the amount; a receipt PDF opens (₹ with Indian grouping).                                                                                                                  |
| O7  | **Move-out** the resident with a deposit deduction and its reason, refund the rest.      | The reason is required; the statement shows the deduction and the refund; the bed is **Available**.                                                                                                      |
| O8  | Log in as the warden (+919000019998), open **Residents** and the bed map.                | The warden sees residents; there is no **Team** or **Reports** menu.                                                                                                                                     |
| O9  | Log in as staff (+919000019992, Ramu), open **Tasks** and **Complaints**.                | Only the tasks and complaints assigned to Ramu; no resident names, money or **Residents** menu.                                                                                                          |

## Admin console (http://localhost:3201) — about 8 minutes

| #   | Do                                                                                          | You should see                                                                                        |
| --- | ------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| A1  | Log in as Demo Admin (+919000019999) with the mobile code.                                  | The dashboard with **Authenticator off (QA)**; the session ends after 30 minutes idle.                |
| A2  | **Verification**: approve one compliance document, reject another with a reason.            | Approved shows **Verified** on the listing; the rejection reason reaches the owner (Mailpit).         |
| A3  | **Photos**: approve O2's photo (upload one in **Listing** first).                           | The PG appears in search once it has rooms and an approved photo.                                     |
| A4  | **Reviews**: publish T7's review.                                                           | It shows on the listing.                                                                              |
| A5  | **Listings**: suspend a listing with a reason, then reinstate it.                           | It disappears from search, then comes back; both are in **Audit**.                                    |
| A6  | As the tenant, **Report a problem** on a booking; then **Bookings** → disputes: resolve it. | The dispute with its reason; resolving needs a note; the tenant is told.                              |
| A7  | Log in as Support (+919000019994) and Finance (+919000019993).                              | Support has no finance pages; finance has no verification pages; neither can approve police requests. |

## Police officer (admin console) — about 7 minutes

| #   | Do                                                                                                 | You should see                                                                                                  |
| --- | -------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------- |
| P1  | Log in as the officer (+919000019996) with the mobile code; open **Authority**.                    | Compliance of hostels in Gachibowli, Madhapur and Kondapur only; no resident names anywhere.                    |
| P2  | **Requests**: request the resident register of one hostel, with a legal reference (an FIR number). | Status waiting; no resident data yet.                                                                           |
| P3  | As Demo Admin approve it; as Demo Admin 2 (+919000019995) approve it too.                          | After the first approval: still waiting (two different admins needed). After the second: open, with its window. |
| P4  | As the officer, open the request: view residents, export the PDF.                                  | The register; the PDF carries a watermark (organisation, request, officer, time, export id).                    |
| P5  | As Demo Admin, open **Audit**.                                                                     | Every view and export by the officer is listed.                                                                 |

## Phone (Expo Go, same Wi-Fi) — about 8 minutes

| #   | Do                                                                                                                                                                     | You should see                                                                                        |
| --- | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------- |
| M1  | Start the stack with `pnpm local:up --phone`. On the laptop: `$env:EXPO_PUBLIC_API_URL = "<API address from local:up>"; pnpm dev:mobile`; scan the QR code in Expo Go. | The app opens. (Windows Firewall may ask to allow Node and Docker on private networks: allow.)        |
| M2  | Tenant mode: log in as 9000020002 (T3), open **Bookings & visits**.                                                                                                    | The same booking as on the web.                                                                       |
| M3  | Owner mode: log in as +919000010001, open the bed map.                                                                                                                 | The same beds as the web console.                                                                     |
| M4  | Turn on airplane mode; record a cash rent payment for a resident.                                                                                                      | "No network: saved on this phone. It will be sent when you're back online."                           |
| M5  | Turn airplane mode off.                                                                                                                                                | The payment is sent once; **Pending rent** on the web console drops by that amount (no double entry). |

## When you are done

- Tell Claude which steps passed or failed (step numbers). Production hosting is AWS ap-south-1 (ADR 0030); the
  Railway-shaped stack stays a local and CI test bed only.
- `pnpm local:down` stops the stack and prints Docker's disk use.
