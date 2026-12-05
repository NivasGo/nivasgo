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

## Open (minor, not fixed in this PR)

- T1 Home hero at 390: less room between the subtitle and the search card.
- T2 Request form at 390: the longest room option reaches the native select's arrow.
- T3, T4 Telugu at 390: one extra wrapped line in the home trust tiles and the visit tab.
- Not seen: the mobile app (Expo) on a device. Its fonts and sizes come from the same tokens
  (`apps/mobile/test/type.test.ts` checks the families and that headings fit 360dp at 1.3× text size), but
  nobody has looked at it on a phone yet. Owner console and admin in Telugu were not captured (the login
  helper matches English labels).
