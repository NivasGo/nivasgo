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
