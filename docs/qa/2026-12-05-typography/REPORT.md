# Typography change: Baloo 2 + Hind, seen on screen (2026-12-05)

Seen by: Claude, looking at each pair of screenshots side by side (not by assertions).

- **Before:** the local stack from main `10f37cb` (http://localhost:3200, admin :3201). Fonts: Anek Latin
  headings, Instrument Sans body, Anek Telugu.
- **After:** branch `feature/typography-baloo-hind` in `next dev` against the same API and data (web :3300,
  admin :3301). Fonts: Baloo 2 headings, Hind body; Baloo Tammudu 2 and Hind Guntur for Telugu.
  Retuned scale: body 17px, small 15px, label 14px, headings about 6% larger.
- Captured with `packages/e2e/shots/qa.shots.ts` (full page, Chromium, scale 1), env
  `QA_DIR=2026-12-05-typography QA_WIDTHS=390,768,1366,1920`, `QA_PREFIX=before|after`, and `QA_LANG=te` for
  the Telugu set. Files: `<before|after>-<page>[-te]-<w>x<h>.png`.
- I checked in the browser that the fonts actually load: `document.fonts` lists Baloo 2 600–700 and Hind
  400/500/600, and the h1 computes to `"Baloo 2"`. All fonts come from the app itself (the CSP stays at
  `font-src 'self'`).

How to read: full-page captures draw fixed bars (the phone tab bar, the listing's sticky bar) once, part-way
down the image. That is the capture, not the page.

## Page × size

| Page                  | Size      | Before                                      | After                                      | What I saw (after)                                                                                                                                                          |
| --------------------- | --------- | ------------------------------------------- | ------------------------------------------ | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| home                  | 390×844   | [png](before-home-390x844.png)              | [png](after-home-390x844.png)              | OK. Hero heading in Baloo 2 700, body in Hind reads larger than before. T1: the hero text now ends ~12 px above the search card (was ~27 px)                                |
| home                  | 768×1024  | [png](before-home-768x1024.png)             | [png](after-home-768x1024.png)             | OK. Two-column search and the trust row wrap the same as before                                                                                                             |
| home                  | 1366×768  | [png](before-home-1366x768.png)             | [png](after-home-1366x768.png)             | OK. Search fields and Popular row on one line; nothing cut                                                                                                                  |
| home                  | 1920×1080 | [png](before-home-1920x1080.png)            | [png](after-home-1920x1080.png)            | OK                                                                                                                                                                          |
| search                | 390×844   | [png](before-search-390x844.png)            | [png](after-search-390x844.png)            | OK. Card facts, "From ₹6,000 a month" and chips on the same lines as before                                                                                                 |
| search                | 768×1024  | [png](before-search-768x1024.png)           | [png](after-search-768x1024.png)           | OK                                                                                                                                                                          |
| search                | 1366×768  | [png](before-search-1366x768.png)           | [png](after-search-1366x768.png)           | OK                                                                                                                                                                          |
| search                | 1920×1080 | [png](before-search-1920x1080.png)          | [png](after-search-1920x1080.png)          | OK                                                                                                                                                                          |
| listing               | 390×844   | [png](before-listing-390x844.png)           | [png](after-listing-390x844.png)           | OK. Sticky bar "₹7,500 a month" + "Request to book" on one line; status tiles fit                                                                                           |
| listing               | 768×1024  | [png](before-listing-768x1024.png)          | [png](after-listing-768x1024.png)          | OK                                                                                                                                                                          |
| listing               | 1366×768  | [png](before-listing-1366x768.png)          | [png](after-listing-1366x768.png)          | OK                                                                                                                                                                          |
| listing               | 1920×1080 | [png](before-listing-1920x1080.png)         | [png](after-listing-1920x1080.png)         | OK. Price panel: "₹7,500 per bed / month" on the baseline; room name wraps as before                                                                                        |
| request form          | 390×844   | [png](before-request-form-390x844.png)      | [png](after-request-form-390x844.png)      | OK, T2 (minor): the longest room option "₹9,000 · 2 sharing · AC · attached bathroom" now reaches the select's arrow (native select clips the end; the price stays visible) |
| request form          | 768×1024  | [png](before-request-form-768x1024.png)     | [png](after-request-form-768x1024.png)     | OK                                                                                                                                                                          |
| request form          | 1366×768  | [png](before-request-form-1366x768.png)     | [png](after-request-form-1366x768.png)     | OK                                                                                                                                                                          |
| request form          | 1920×1080 | [png](before-request-form-1920x1080.png)    | [png](after-request-form-1920x1080.png)    | OK                                                                                                                                                                          |
| owner dashboard       | 390×844   | [png](before-owner-dashboard-390x844.png)   | [png](after-owner-dashboard-390x844.png)   | OK                                                                                                                                                                          |
| owner dashboard       | 768×1024  | [png](before-owner-dashboard-768x1024.png)  | [png](after-owner-dashboard-768x1024.png)  | OK                                                                                                                                                                          |
| owner dashboard       | 1366×768  | [png](before-owner-dashboard-1366x768.png)  | [png](after-owner-dashboard-1366x768.png)  | OK. Tile figures (8 / 12, 4, ₹0, ✓ Active) line up; sidebar labels on one line                                                                                              |
| owner dashboard       | 1920×1080 | [png](before-owner-dashboard-1920x1080.png) | [png](after-owner-dashboard-1920x1080.png) | OK                                                                                                                                                                          |
| admin dashboard       | 390×844   | [png](before-admin-dashboard-390x844.png)   | [png](after-admin-dashboard-390x844.png)   | OK                                                                                                                                                                          |
| admin dashboard       | 768×1024  | [png](before-admin-dashboard-768x1024.png)  | [png](after-admin-dashboard-768x1024.png)  | OK                                                                                                                                                                          |
| admin dashboard       | 1366×768  | [png](before-admin-dashboard-1366x768.png)  | [png](after-admin-dashboard-1366x768.png)  | OK. 12 tiles, values on one row each, nav labels on one line                                                                                                                |
| admin dashboard       | 1920×1080 | [png](before-admin-dashboard-1920x1080.png) | [png](after-admin-dashboard-1920x1080.png) | OK                                                                                                                                                                          |
| home (Telugu)         | 390×844   | [png](before-home-te-390x844.png)           | [png](after-home-te-390x844.png)           | OK, T3: trust tiles wrap one line more ("బుక్ చేసే / ముందు చూసి / రండి")                                                                                                         |
| search (Telugu)       | 390×844   | [png](before-search-te-390x844.png)         | [png](after-search-te-390x844.png)         | OK                                                                                                                                                                          |
| listing (Telugu)      | 390×844   | [png](before-listing-te-390x844.png)        | [png](after-listing-te-390x844.png)        | OK. Vowel signs not clipped; sticky bar fits                                                                                                                                |
| request form (Telugu) | 390×844   | [png](before-request-form-te-390x844.png)   | [png](after-request-form-te-390x844.png)   | OK, T4: the "సందర్శన షెడ్యూల్ చేయండి" tab now wraps to two lines, like the "Request to book" tab beside it already did                                                            |

## Mobile app (Android emulator)

The app's release APK on the Android emulator in CI (API 34, 1080×2400, the `mobile-device.yml` Maestro
run; JavaScript bundled into the APK, photos from the seeded stack). Before: run 47470685103 on main
`51ff253` (Anek / Instrument Sans). After: run 47559617182 on `02daf88` (this change, Baloo 2 / Hind). The
listings differ between the two runs because the seed's distances and order were not the same; the screens are.

| Screen              | Before                                  | After                                  | What I saw (after)                                                                                                                                   |
| ------------------- | --------------------------------------- | -------------------------------------- | ---------------------------------------------------------------------------------------------------------------------------------------------------- |
| home                | [png](app-before-home-1080x2400.png)    | [png](app-after-home-1080x2400.png)    | OK. "Your place in a new city." now fits on one line; the subtitle ends well above the search card; fields, labels and the Search button are centred |
| search results (PG) | [png](app-before-search-1080x2400.png)  | [png](app-after-search-1080x2400.png)  | OK. Chips, "Sort by", card facts and "From ₹9,500 a month" on the same lines as before                                                               |
| listing             | [png](app-before-listing-1080x2400.png) | [png](app-after-listing-1080x2400.png) | OK. Sticky bar "₹8,400 a month" + "Request to book" on one line; the room line truncates a few letters earlier ("attached …")                        |
| request to book     | [png](app-before-request-1080x2400.png) | [png](app-after-request-1080x2400.png) | OK. Room, date and stay chips fit; ₹ amounts line up; the consent line now wraps to three lines beside its switch                                    |

## Open (minor)

- T1 Home hero at 390: less room between the subtitle and the search card. Fixed in the follow-up PR: see
  "Follow-up" below.
- T2 Request form at 390: the longest room option reaches the native select's arrow.
- T3, T4 Telugu at 390: one extra wrapped line in the home trust tiles and the visit tab.
- Owner console and admin in Telugu were not captured (the login helper matches English labels).

## Follow-up (fix/home-hero-media-localhost)

Local stack rebuilt from the branch (`local:down` then `local:up`, data kept), opened in Chromium at
http://localhost:3200.

| What                        | Screenshot                                                               | What I saw                                                                                                                                                                       |
| --------------------------- | ------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Home hero at 390×844 (T1)   | [png](followup-home-390x844.png) (before: [png](after-home-390x844.png)) | Fixed. The phone hero grows with its text and keeps 3rem below it: 32 px between the subtitle and the search card (measured; was ~12 px after the font change, ~27 px before it) |
| Photos at 1366×768, home    | [png](followup-home-photos-1366x768.png)                                 | Hero and listing photos load from `http://localhost:9200/nivasgo-media/…` (was `http://192.168.0.118:9200`). No console errors, no HTTP ≥ 400                                    |
| Photos at 1366×768, listing | [png](followup-listing-photos-1366x768.png)                              | All three gallery photos load. The only images not loaded on either page are `loading="lazy"` carousel slides that are hidden (0×0); their URLs return 200 directly              |

> Removed 2026-12-20: screenshots in this folder that showed a real-looking mobile number (outside the +91 9000 demo range) were deleted; links to them no longer resolve.
