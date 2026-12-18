# NivasGo — Design spec (v1)

This folder is the **source of truth for UI/UX**. Build screens to match these designs: layout, copy,
sizes and colours. Where a screen and this README disagree, this README wins.

- `screens/` — 20 screens as HTML with inline styles. They were made in a design canvas, so ignore
  the canvas wrapper tags (`<x-dc>`, `<helmet>`, `<sc-for>`, `<sc-if>`, `{{ … }}` and the
  `class Component extends DCLogic` script). Read the markup and inline styles as the visual spec;
  the sample data for each screen sits in its `renderVals()` function.
- `photos/` — stock photos used as **placeholders** for owner-uploaded photos (see `photos/CREDITS.md`).
  In production, every listing photo comes from the owner's uploads.

## Screen index

| Surface | File | Screen |
|---|---|---|
| Tenant website (desktop, 1440) | `screens/web/Home.dc.html` | Home: city picker, search, beds available near you, localities, footer |
| | `screens/web/Search.dc.html` | Search results: left filters, result list, sort, map button, pagination |
| | `screens/web/Listing.dc.html` | Listing: gallery, tabs, rooms & rent, amenities, food, rules, verification, reviews, location, sticky booking card |
| | `screens/web/Account.dc.html` | Bookings & visits: list + booking timeline + payment due |
| Tenant app (phone, 390×844) | `screens/Main.dc.html` | Home |
| | `screens/tenant/Results.dc.html` | Search results |
| | `screens/tenant/Listing.dc.html` | Listing |
| | `screens/tenant/Request.dc.html` | Schedule visit / Request to book (tabs) |
| | `screens/tenant/MyRequests.dc.html` | Bookings & visits |
| | `screens/tenant/Pay.dc.html` | Pay to confirm (UPI) |
| | `screens/tenant/Review.dc.html` | Review your stay |
| Owner console (desktop) | `screens/owner/Dashboard.dc.html` | Dashboard |
| | `screens/owner/BedMap.dc.html` | Beds (floor plan by room) |
| | `screens/owner/Checkout.dc.html` | Move-out & deposit refund |
| | `screens/owner/ListingEditor.dc.html` | Listing & photos editor |
| Owner app (phone) | `screens/ownerapp/Today.dc.html` | Today (Telugu) |
| | `screens/ownerapp/Requests.dc.html` | Booking request (accept / decline) |
| Admin | `screens/admin/Verification.dc.html` | Compliance document verification queue |
| | `screens/admin/Authority.dc.html` | Authority (police / officials) view + access request |
| Foundations | `screens/design/Foundations.dc.html` | Colours, type, components, wording |

## Tokens

Source: `packages/ui-tokens/src/tokens.json` (generates the Tailwind theme for web/admin and the
`tokens` object for mobile). CI (`scripts/ci/check-design-tokens.mjs`) fails on any hex/rgb colour,
font size or font family written outside the tokens in apps/web, apps/admin and apps/mobile.

| Token | Value | Use |
|---|---|---|
| `ink` | `#0E2236` | Text, headings, primary buttons, footer background |
| `ink-hover` | `#22405F` | Hover on ink buttons and links |
| `ink-muted` | `#4C5666` | Secondary text (7.4:1 on white) |
| `ink-subtle` | `#6A7280` | Captions, placeholders (large or non-essential text only) |
| `accent` | `#E2583E` | Coral fills: logo step, small highlights. Never body text. |
| `accent-text` | `#B63A22` | Coral text (type labels, step numbers); owner console: icons on `accent-tint`, the key-action fill and count badges (white text, 5.9:1) |
| `accent-tint` / `accent-hover` | `#FDECE7` / `#962F1B` | Coral icon tiles and the current tab/menu item's icon; hover on coral (`accent-text`) buttons |
| `available` / `available-bg` | `#1E7A46` / `#E8F3EC` | Only "beds available" / availability. Nothing else is green. |
| `warn` / `warn-bg` / `warn-text` | `#B26A00` / `#FFF4E0` / `#8A5300` | Pending: amber border/dot on the pale background; text uses `warn-text` (amber `#B26A00` text is only 3.9:1 on `#FFF4E0`) |
| `danger` / `danger-bg` | `#C62828` / `#FDECEA` | Errors only |
| `surface` | `#FFFFFF` | Page background (no cream, no beige) |
| `surface-subtle` | `#F5F6F8` | Bands and panels |
| `line` | `#E6E7EA` | Borders, dividers |
| `line-input` | `#8C939E` | Input borders (3:1 non-text contrast) |
| `focus` | `#2D4BE0` | Focus ring, 2px, offset 2px |
| `scrim`, `on-ink-muted`, `on-ink-line` | translucent | Photo overlays; text and dividers on ink |
| Radius | 12 inputs and small cards (`control`, `card`) · 18 listing cards and photos (`photo`) · 24 panels (`panel`) · 28 hero (`hero`) · pill (`chip`) for buttons and chips only | |
| Shadow | `shadow-float` = `0 14px 44px rgba(9,16,30,.16)` | Only the floating search bar and menus |

The tests in `packages/ui-tokens/test` check every text pairing for 4.5:1 and input borders for 3:1.

## Type

- **Headings:** Baloo 2, weight 600 (`type-h1`, `type-h2`, `type-h3`) and 700 (`type-display`, `type-band`),
  letter-spacing -0.01em. Telugu headings: web Baloo Tammudu 2 (same weights); app Hind Guntur SemiBold/Bold, because
  Android drops the virama (్) when drawing Baloo Tammudu 2 ("లాగిన" for "లాగిన్"). Only fonts checked on the
  emulator may draw Telugu in the app (`ANDROID_TELUGU_FONTS`, apps/mobile/src/type-core.ts).
- **Body and UI:** Hind 400/500/600 (700 only for `<strong>`). Telugu body: Hind Guntur (line height 1.6).
- **Hindi** (headings and body): Noto Sans Devanagari, 400-700 (line height 1.6; headings 1.35). Web: one variable
  file that downloads only when a page has Devanagari text; app: static files per weight. Draft, needs native review.
- Families are tokens (`fontFamily` in `packages/ui-tokens/src/tokens.json` → `font-heading`, `font-body`;
  mobile: `font()` in `apps/mobile/src/type-core.ts`). Components never name a font (CI rule `font-family`).
- All fonts are OFL (github.com/google/fonts), self-hosted: `packages/ui-tokens/fonts` (licences in
  `fonts/src`), built by `scripts/build_fonts.py` (web WOFF2, mobile static TTFs). The CSP allows fonts from
  `'self'` only: never link Google Fonts or another font CDN. Telugu and Devanagari files download only when a
  page has that script (`unicode-range`).
- The build adjusts two things in the files, so web and mobile match: Hind and Baloo 2 get vertical metrics
  that centre capitals in the line box (as shipped, text sat low in buttons and pills), and Hind / Hind
  Guntur get tabular figures (`tnum`, which they lack), so `tabular-nums` lines up prices.
- Why the sizes are what they are (retuned 2026-12-05 for these fonts): Hind and Baloo 2 are about 7%
  narrower than Instrument Sans and Anek, and Baloo 2 has a smaller x-height. Body is therefore 17px (it
  takes the space 16px Instrument Sans took, with a larger x-height) and headings are about 6% larger,
  so line lengths and wrapping stay as approved.

Sizes are **rem** (root 16px, never changed), so browser zoom and the OS text-size setting work. Headings
and lead are **fluid**: they grow with the window between a phone floor and a cap, so a 1366×768 laptop
(or 1920×1080 at Windows 125–150% scaling) gets a smaller hero than a 1920×1080 monitor. Line heights are
unitless. The app uses the phone end of the scale (`app` in tokens.json) and follows the phone's font-size
setting up to 1.3× (`TEXT_SCALING` on every Text and TextInput).

| Role | Web size | ≈ phone · 1366×768 · 1920×1080 | Line height | App | Class |
|---|---|---|---|---|---|
| display (home hero only) | `min(clamp(2.25rem, 1.15rem + 2.75vw, 4rem), 6.8vh)`, weight 700 | 36 · 52 · 64 | 1.05 | 33/36 | `type-display` |
| band (owners band) | `clamp(2.375rem, 1.7rem + 1.7vw, 3.125rem)`, weight 700 | 38 · 50 · 50 | 1.08 | 33/38 | `type-band` |
| h1 (page titles) | `clamp(1.875rem, 1.275rem + 1.7vw, 2.875rem)` | 30 · 43.5 · 46 | 1.15 | 30/34 | `type-h1` |
| h2 (sections) | `clamp(1.5625rem, 1.15rem + 1.3vw, 2.25rem)` | 25 · 36 · 36 | 1.2 | 25/31 | `type-h2` |
| h3 (card and panel titles) | `clamp(1.1875rem, 1.05rem + 0.45vw, 1.4375rem)` | 19 · 23 · 23 | 1.3 | 19/25 | `type-h3` |
| lead | `clamp(1.0625rem, 1rem + 0.3vw, 1.1875rem)` | 17 · 19 · 19 | 1.55 | 17/26 | `text-lead` |
| value (figures in tiles) | `1.125rem` | 18 | 1.4 | 18/25 | `text-value` |
| body | `1.0625rem` | 17 | 1.5 | 17/26 | `text-body` |
| small | `0.9375rem` | 15 | 1.47 | 15/22 | `text-small` |
| label | `0.875rem`, weight 600 | 14 | 1.36 | 14/19 | `text-label` |

- Never below 13px, never above 64px. No uppercase letter-spaced labels. Prices use tabular numbers (`tabular-nums`).
- Owner console and admin page titles use `type-h2` (a 46px h1 next to a sidebar is too loud).
- No px font sizes anywhere; Tailwind lengths are rem (CI: `scripts/ci/check-design-tokens.mjs`, rule
  `px-length`; px only for border and focus-ring widths).

## Brand (interim)

The final logo comes from a brand designer later. Until then: an arched door with a keyhole standing on
a coral step, plus "NivasGo" in Instrument Sans 700, 24px, -0.02em (outlined, so no font is needed; the source font
stays in `packages/ui-tokens/brand/font` for the logo build only, the apps do not load it).

- Everything lives in `packages/ui-tokens/brand`: `mark.svg`, `mark-white.svg`, `lockup.svg`,
  `lockup-white.svg`, and `build_brand.py`, which renders every derived file from them: the app icon
  (1024, navy with the white mark at 62%), Android adaptive icon, splash (navy + white mark), web and
  admin favicons (16/32 .ico, SVG, 180 apple-touch, 192/512 for the web manifest) and the app's lockup PNGs.
- Lockup: mark 30px, 10px gap, name. On ink backgrounds mark and name are white; the step stays coral.
- To swap the logo: replace the SVGs (or the mark path in `build_brand.py`) and rerun the script.

## Wording (mandatory — use exactly these)

| Use | Never |
|---|---|
| **Available** (beds) | free |
| **Schedule visit** | tour, visit first, request visit |
| **Request to book** | book now, book a bed |
| **Booking amount** · **Payment due** | token |
| **Move-in / Move-out** (Telugu: చేరిక / వెళ్లిపోవడం) | check-in / check-out |
| **Pending rent** | dues |
| **Payments** (owner menu item); **Money** only as the owner nav group and phone tab (Srini, 2026-12-07) | money (anywhere else) |
| **Bookings & visits** (tenant menu) | my requests |
| **Resident** (owner side) | tenant (on owner screens) |
| **Place to live**, **property**, **room**, **bed** (umbrella words) | PG / PGs as the umbrella word (only for the type itself: type labels, type pages) |
| **Property owner** · **List your property** · **Your property** | PG owner · List your PG · Your PG |
| **Move-in / Move-out** | tonight, stay the night, per night, check-in / check-out (not a hotel) |

NivasGo lists **places to live**: PGs, hostels, co-living and student housing (more types later; the
`property_types` table). Use a type name only where it is specific ("Hostel · Men" on a card, the
/hostels/hyderabad page). "Who can stay" (women / men / anyone) is separate from the type. The i18n tests
fail on "PG"/"PGs" outside type labels and type pages, and on hotel words.

### Hindi wording (draft, needs native review: `packages/i18n/REVIEW-hi.md`)

| English | Hindi | Never (Hindi) |
|---|---|---|
| Available (beds) | उपलब्ध | फ्री, मुफ़्त |
| Schedule visit | विज़िट शेड्यूल करें | टूर |
| Request to book | बुक करने का अनुरोध करें | अभी बुक करें, बेड बुक करें |
| Booking amount · Payment due | बुकिंग राशि · भुगतान बाकी | टोकन |
| Move-in / Move-out | मूव-इन / मूव-आउट | चेक-इन / चेक-आउट |
| Pending rent | बकाया किराया | ड्यूज़ |
| Payments | भुगतान | |
| Bookings & visits | बुकिंग और विज़िट | मेरे अनुरोध |
| Resident | निवासी | |
| Held for booking · Occupied · On notice · Repair | बुकिंग के लिए रोका गया · भरा हुआ · नोटिस पर · मरम्मत में | |

The i18n tests ban the right-hand column in `hi.ts`. Brand, reference prefixes (BK-, PY-), ₹ and digits stay as is.
Hindi has no reviewed strings yet; the Hindi font is Hind (Devanagari), as for Telugu body text. SMS (DLT) and
WhatsApp templates are English / Telugu only until Hindi versions are registered; email and push have Hindi.

Status words:
- Bed: Available · Held for booking · Occupied · On notice · Repair
- Visit: Requested · Confirmed · New time proposed · Completed · Declined · Expired
- Booking: Requested · Accepted (bed held) · Confirmed (paid) · Moved in · Moved out · Declined · Expired
- Freshness: "Updated today / yesterday / N days ago"; owners are reminded at 5 days; at 7 days people see
  "Availability may be out of date"; listings not confirmed in 14 days are hidden
- Badge: "✓ Verified" or "Verification pending · <reason>"

Formats: ₹1,38,500 (Indian grouping) · "per bed / month" · "Wed, 2 Dec" · "6:00 PM" · IST.

## UX rules

1. Availability first: every listing card shows beds available and when it was updated.
2. Always give the reason: badges, rejections and deposit deductions carry a reason.
3. Privacy shows in the UI: locality + approximate map until a visit/booking is accepted; phone shared
   only after acceptance; staff see first names only; admin/authority screens state that viewing is logged.
4. No payment to send a request. Booking amount only after the owner accepts; show the countdown.
5. Move-out: deductions + refund must equal the deposit held; each deduction needs a reason.
6. Telugu and English everywhere. 360px phones, 44px touch targets, contrast ≥ 4.5:1.

## Layout

The UI fits the screen it is opened on. Everything below is a token in `tokens.json` (`layout`).

- 8px grid. Page container (`page` utility): max 80rem, side padding `clamp(1rem, 4vw, 3.5rem)`.
- Header (`h-header`): 3.5rem on phones, 4rem from 48rem wide, 4.5rem at ≥ 1440px wide **and** ≥ 900px tall.
  The full nav shows from 80rem (the `nav:` variant); narrower screens get the menu button, so the nav
  never wraps.
- Gaps between page sections: `gap-section` = `clamp(2.5rem, 6vw, 4.5rem)`.
- Home hero: `min-h-hero` = `clamp(26rem, 66vh, 37.5rem)` from 48rem wide, so the next section peeks above
  the fold on a 1366×768 laptop. Below 48rem the hero is as tall as its content: the type chips scroll
  sideways and the search stacks (Where full width; Who · Move in · Budget; a full-width Search button).
- Card grids: `grid-cards` = `repeat(auto-fill, minmax(17rem, 1fr))` (1 column on phones, 2 on tablets,
  3–4 on wide screens); `grid-cards-fit` stretches a short row (the home page's 3 cards).
- Phone 360–767: one column, bottom navigation (Home · Search · Bookings · Account), sticky action bar.
- Tablet 768–1279: two columns; the owner console sidebar shows icons only until opened ("Show menu names",
  remembered), the admin sidebar stays open (see "Console navigation").
- Desktop ≥1280: search = left filters + list (map behind a button); listing = content + sticky
  booking card. Owner console and admin: left sidebar, content max 75rem.

### Console navigation (approved pattern, Srini 2026-12-07)

The owner console never turns its menu into a top bar or a sideways-scrolling tab row at any width.

- **Owner, phones (below 768px), web and app:** a bottom bar, icon over name, 44px+ targets:
  **Today · Money · Residents · Tasks · More**. Money opens a hub: "So far this month" and Pending rent, Record
  rent and Add expense, then Payments, Income & expenses and Reports. When more went out than came in, "So far
  this month" shows the amount in red with a plain sentence and its reasons from the figures ("Spent more than
  received so far: salaries were paid on 1 Dec, ₹16,000 rent still to collect"), never "-₹". Income & expenses
  (web and app) and its Reports say a loss the same way: red amount without a sign and "Spent more than received
  so far" (a range that has ended: "Spent more than received"); the PDF summary line too, the CSV keeps the sign. Residents holds
  Requests first (with the number waiting), then the bed map, search (name, room or phone) and one card per
  resident with Call, WhatsApp and Record rent (while they owe). While a resident owes rent, WhatsApp becomes
  **Remind** (also on Today's "hasn't paid" rows, next to Record rent): the owner's own WhatsApp opens (wa.me)
  with a reminder in the resident's language (first name, amount, "pending rent up to <month>", and the pay link
  when online payment is on); NivasGo sends and logs no text (owner walk fixes, 2026-12-07). The Residents tab carries a badge with the
  requests waiting for an answer. More is a full-screen menu with every section in the groups below, then Log
  out. Staff get **Bed map · Tasks · Complaints · Account** (no More, no badge). Pages keep bottom padding so the
  bar never covers content.
- **Owner, header (every width):** one slim line with the property switcher (name + chevron; the options show
  name and locality) and the language menu. Not a card.
- **Owner, 768px and wider:** a left sidebar with icons and names in groups: **Daily** (Today, Tasks,
  Complaints) · **Money** (Payments, Income & expenses, Reports) · **Residents** (Requests with the number
  waiting, Residents, Bed map) · **Property** (Rooms & rent, Listing & photos, Reviews, Compliance, Add
  property) · **Team & account** (Staff & logins, Plan & billing, Account). Rows are 40px; the sidebar scrolls
  on its own when the groups don't fit. 768–1279: icons only (names as tooltips and for screen readers) until
  "Show menu names" opens it; 1280+: always open. More (phones) has the same groups, Add property included.
- **Staff & logins** (one page, Srini 2026-12-07): the people who work at the property (salary, advances,
  payments) and, below, the logins that may open the console (wardens and staff); `/owner/team` redirects to it.
- **Roles:** wardens see no Staff & logins, Reports, Plan & billing or Add property; staff see Tasks,
  Complaints, Bed map and Account only. A group with nothing left is not shown.
- **Names are never cut** ("…"): a long Telugu name wraps to a second line (sidebar, More, bottom bar).
- **Owner console styling** (Srini, owner experience pass 2026-12-07, item 5: "a premium product, not an admin
  template", matching the public site's brand). Web (`apps/web/src/components/owner/ui.tsx`) and app
  (`apps/mobile/src/screen.tsx` `s.panel`, `Icon.tsx` `IconTile`) share these rules:
  - **Logo in the header at every width**, phones included: the lockup, then a thin divider and the property
    switcher; on web phones the language menu shows the globe only (its name stays in the label). The app's owner
    tabs carry the logo and the property line in the top bar; the page title becomes the first heading.
  - **Fewer bordered boxes:** sections are soft panels (`surface-subtle`, radius `panel`, no border) on the white
    page; items inside a panel (request cards, deductions) are white. Tables sit on the page with row dividers
    only. Filter and tab chips: selected ink, others `surface-subtle` (no outline). The sidebar is a
    `surface-subtle` column; the current item is a white row with a coral icon.
  - **Money figures:** a quiet label (small, `ink-muted`, with its icon tile), the amount large (`type-h2`,
    tabular), then the detail in small text. A two-line figure (received and spent) is one step smaller (`type-h3`).
  - **Brand colour:** the one key action of a page is coral (`btn.brand` / `kind="brand"`: `accent-text` fill,
    white text, hover `accent-hover`): Record rent (Today, Money, Payments), Add expense (Income & expenses), Move-in
    (Residents), Add task (Tasks). Everything else stays ink or quiet. Count badges (Requests, Residents tab) are
    `accent-text` with white text. Status pills keep their meaning colours (green only for availability).
  - **Icons with brand tint:** section titles, figures and menu rows (Money, More, Residents) put their icon on a
    coral tile (`IconTile`: `accent-tint` with `accent-text`, like the public home page's trust strip); the phone
    bottom bar's current tab sits on an `accent-tint` pill with a coral icon (web and app).
- **Admin console:** the same groups idea: a sidebar from 768px (Overview · Trust & safety · Bookings & finance
  · Support & messages · System · Police & officials, each person seeing only their sections); on phones a
  header with a Menu button that opens the groups full screen.
- **Check:** CLAUDE.md "Owner navigation check" (`packages/e2e/shots/nav-check.shots.ts`).
- Tested sizes (`packages/e2e/tests/layout.spec.ts`, home, search, listing, log in, sign up, owner
  dashboard, admin): 360×800, 390×844, 412×915, 768×1024, 1024×768, 1280×720, 1366×768, 1536×864,
  1440×900, 1920×1080. It fails on horizontal scrolling, text below 13px or above 64px, tap targets under
  44px on phones, a hero over 70% of a laptop screen, and a header nav that wraps.
