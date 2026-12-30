# Fluid UI on every app screen — iOS check, 29 Dec 2026

Branch `feature/fluid-ui`. iOS simulators: iPhone SE (375×667), iPhone 17 (402), iPhone 17 Pro Max (440).
Real phone: iPhone SE 2nd gen, iOS 26.5 (375 pt). Demo seed accounts only.

## Scale

Sizes grow from 360 to 440 and on to tablets, and never shrink as the width grows. Text grows about 9% at 440,
spacing 25% and page padding 33%. Below 360, text keeps the 13 px floor (14 for Telugu and Hindi).
Values come from the code (`src/type-core.ts`, `src/metrics.ts`):

| Width (pt)       | 320  | 360   | 375     | 402   | 440     | 768     |
| ---------------- | ---- | ----- | ------- | ----- | ------- | ------- |
| Body size / line | 15.5 | 17/26 | 17.5/27 | 18/28 | 18.5/29 | 20.5/32 |
| Telugu body line | —    | 33    | 34      | 35    | 36      | —       |
| Page edge        | 16   | 16    | 17      | 19    | 21      | 26      |
| Home gutter      | 20   | 20    | 21      | 23    | 27      | 33      |

## Measured on the simulators (accessibility frames, pt)

"Before" is `main` before this branch; "after" is this branch.

| Screen          | Element                       | 375 before | 375 after | 440 before | 440 after |
| --------------- | ----------------------------- | ---------- | --------- | ---------- | --------- |
| Home            | page gutter (headline x)      | 20         | 21        | 20         | 27        |
| Home            | "Every place verified" w × h  | 209×22.5   | 216×23.5  | 209×22.3   | 230×25.3  |
| Search          | "Places in Hyderabad" height  | 22.5       | 23.5      | 22.3       | 25.3      |
| Listing         | title x / height              | 52/26.5    | 53/27.5   | 52/26.3    | 58/29.3   |
| Request to book | title height                  | 23.5       | 24.5      | 23.3       | 25.3      |
| Owner Today     | page edge x / greeting height | 16/25.5    | 17/26.5   | 16/25.3    | 21/28.3   |
| Money           | page edge x / heading height  | 16/25.5    | 17/26.5   | 16/25.3    | 21/28.3   |
| Residents       | page edge x / heading height  | 16/25.5    | 17/26.5   | 16/25.3    | 21/28.3   |

At 402: page edge 19, Home gutter 23, heading line 27.3.

## Images

| File                                         | Shows                                                                                                                                |
| -------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------ |
| `home-375-440-before-after.png`              | Home, before/after at 375 and 440                                                                                                    |
| `search-375-440-before-after.png`            | Search                                                                                                                               |
| `listing-375-440-before-after.png`           | Listing                                                                                                                              |
| `request-375-440-before-after.png`           | Request to book                                                                                                                      |
| `today-375-440-before-after.png`             | Owner Today                                                                                                                          |
| `money-375-440-before-after.png`             | Money                                                                                                                                |
| `residents-375-440-before-after.png`         | Residents                                                                                                                            |
| `xl-tabbar-badge-440-en-te-hi.png`           | Largest text: owner tab labels in full and the badge whole, en/te/hi                                                                 |
| `xl-fixes-440-en-te.png`                     | Largest text: "Meter readings" and "Who's staying" wrap instead of being cut                                                         |
| `xl-fixes-375-en.png`, `xl-fixes-375-te.png` | Largest text at 375: Home, Today, Residents, Meter readings, UPI panel and message, Request to book, back to listing, back to Search |
| `upi-message-scrolls-into-view-375-xl.png`   | Largest text at 375: after Open UPI app fails, the message scrolls into view                                                         |
| `telugu-heading-vs-body-ios-375.png`         | Telugu proof: each heading next to the same word in body text and in Hind Guntur                                                     |

## Telugu proof (iOS, 375, normal size)

Each heading was compared letter by letter, zoomed in, with the same word in body text and in the font's own
rendering. All vowel signs and conjuncts are whole: బాకీ అద్దె (ీ, ద్ద, ె), ఫోటోలు (both ో), నివాసితులు
(ి ా ి ు ు), చెల్లింపు సెట్టింగ్‌లు (ల్ల, ట్ట), పాస్‌వర్డ్ రీసెట్ చేయండి (ర్డ్, ీ, ే).

## Fixes in this branch beyond the scale

- Telugu on Android now uses the font's own line (1.888) with text centred, as on iOS; Hindi has its own minimum.
- Largest text: owner tab labels show in full down to 320 in en/te/hi; the Residents badge is drawn whole.
- Largest text: after Open UPI app fails, the message scrolls into view.
- Android back: Request to book → listing → wherever the person came from (tab history).
- "API not reachable": the status check now retries (2, 5, 10, 30 s) and rechecks when the app comes back to the front.
- Small phones: the password field's Go key logs in, and Log in can be scrolled above the keyboard.

## Web (report only)

Chrome at 390: Telugu headings are not cut. Some subscripts reach past the heading's line box (line height about
1.2), but overflow is visible, so nothing is clipped. Lines of a wrapped Telugu heading can touch. Safari not checked.

## Not seen

- 320 wide: no simulator runtime that small is installed, and the real phone was offline for Display Zoom.
  The sizes at 320 come from the code and the unit tests.
- Real iPhone re-check of the fluid build, and login after a phone restart: the phone stayed unavailable
  after a restart and needs to be unlocked once.
- Some sub-pages in Telugu and Hindi, where the tour's taps used English labels.

## Review round (Srini's #302 review)

Checked on the iPhone SE (iOS 26.5, Release build, demo accounts) at 375, and at 320 through Display Zoom (set back
to Default afterwards), plus the 375 simulator for links.

- **Nothing is cut.** The listing bar's room line wraps at any width, language and text size. Prices, room
  details, picked values, segment and tile labels, language and city pills, and screen titles show in full.
  Only names people typed may end in "…" (property names, a picked place). `test/one-line-text.test.ts` fails
  on any other `numberOfLines`.
- **Header grows with its title.** The bar has padding above and below, and the right side (property switcher)
  takes at most half. At 320 with the largest text, "Meter readings" and "మీటర్ రీడింగ్‌లు" wrap between
  words and don't touch the status bar.
- **Deep links (Release, no dev client).** All seven open the right screen, app closed and already open:
  listing, bookings, pay, invite, reset password, payment and owner requests. Fixed along the way: with the app
  closed, an owner request link logged the owner out (two rotations of one refresh token at launch).
  Details: `docs/runbooks/ios-release.md`.
- **Real iPhone:**
  - login after a phone restart passes;
  - Log in with the keyboard up passes (en, and te at the largest text): the Go key logs in and the button can
    be scrolled above the keyboard;
  - the move-in calendar (and next month), sign-up, "how do you want to pay" (nothing paid) and opening a
    resident by tapping all pass;
  - main screens at 320 pass in en and te, normal and largest text.
- **Not re-shot:** the 440 "after" frames of the before/after images. The Mac ran out of memory (10 GB swap
  full) and the 440 simulator's test runner kept crashing. The listing bar at 440 wasn't re-checked after this
  round.

| File                                        | Shows                                                                             |
| ------------------------------------------- | --------------------------------------------------------------------------------- |
| `review-listing-bar-375-iphone-en-te.png`   | Listing bar and Request to book at 375, en and te: room line in full              |
| `review-header-320-xl-iphone-en-te.png`     | 320, largest text: Meter readings header and Today tiles, en and te               |
| `review-320-xl-iphone-tenant-en.png`, `-te` | 320, largest text: tenant main screens                                            |
| `review-deep-links-release-iphone.png`      | Phone, Release: seven links, app closed (top) and open (bottom), logged in        |
| `review-deep-links-release-sim-375.png`     | Simulator, Release, `simctl openurl`: the same links (unsigned build, logged out) |

## Second review round (trust tiles, result badges)

Real iPhone SE, Release build. 375 is the phone's own width; 320 is Display Zoom (Larger Text). Largest text
(Accessibility XXXL).

- **Home trust tiles:** each word is measured on the device in the tile's own font and size. Two columns only
  when the longest word fits half a row, so no word is broken. Results at the largest text:
  - en and te at 375 and 320: one column;
  - hi at 320: two columns (every Hindi word fits);
  - none breaks inside a word. `test/tile-columns.test.ts` covers the rule.
- **Result cards:** Verified and the safety score share one wrapping row on the photo. At 320 in te they no
  longer overlap: the safety score sits below Verified. Where both fit (375, and en at 320) they stay side by
  side.

| File                                          | Shows                                                        |
| --------------------------------------------- | ------------------------------------------------------------ |
| `review2-trust-tiles-xl-375-320-en-te-hi.png` | Trust tiles, largest text: 375 te/en, 320 te/en/hi           |
| `review2-result-badges-xl-375-320-en-te.png`  | First results, largest text: 375 te/en, 320 te (two), 320 en |
