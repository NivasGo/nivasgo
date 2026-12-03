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
| `accent-text` | `#B63A22` | Coral text (type labels, step numbers) |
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

- **Headings:** Anek Latin, weight 600, letter-spacing -0.01em, width 106–112% (`type-display`,
  `type-h1`, `type-h2`, `type-h3`). Telugu headings: Anek Telugu.
- **Body and UI:** Instrument Sans 400/500/600. Telugu body: Anek Telugu (line height 1.6).
- All fonts are OFL (github.com/google/fonts), self-hosted: `packages/ui-tokens/fonts`
  (licences in `fonts/src`), built by `scripts/build_fonts.py` (web WOFF2, mobile static TTFs).

| Role | Desktop (≥768px) | Mobile | Class |
|---|---|---|---|
| display (home hero only) | 64/66, width 112% | 40/44 | `type-display` |
| h1 (page titles) | 44/50 | 30/36 | `type-h1` |
| h2 (sections) | 34/40, width 108% | 26/32 | `type-h2` |
| h3 (card and panel titles) | 22/28, width 106% | 20/26 | `type-h3` |
| lead | 18/28 | 17/26 | `text-lead` |
| body | 16/24 | 16/24 | `text-body` |
| small | 14/20 | 14/20 | `text-small` |
| label | 13/18, weight 600 | 13/18 | `text-label` |

- Never below 13px. No uppercase letter-spaced labels. Prices use tabular numbers (`tabular-nums`).
- Owner console and admin page titles use `type-h2` (a 44px h1 next to a sidebar is too loud).

## Brand (interim)

The final logo comes from a brand designer later. Until then: an arched door with a keyhole standing on
a coral step, plus "NivasGo" in Instrument Sans 700, 24px, -0.02em (outlined, so no font is needed).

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
| **Payments** (owner menu) | money |
| **Bookings & visits** (tenant menu) | my requests |
| **Resident** (owner side) | tenant (on owner screens) |
| **Place to live**, **property**, **room**, **bed** (umbrella words) | PG / PGs as the umbrella word (only for the type itself: type labels, type pages) |
| **Property owner** · **List your property** · **Your property** | PG owner · List your PG · Your PG |
| **Move-in / Move-out** | tonight, stay the night, per night, check-in / check-out (not a hotel) |

NivasGo lists **places to live**: PGs, hostels, co-living and student housing (more types later; the
`property_types` table). Use a type name only where it is specific ("Hostel · Men" on a card, the
/hostels/hyderabad page). "Who can stay" (women / men / anyone) is separate from the type. The i18n tests
fail on "PG"/"PGs" outside type labels and type pages, and on hotel words.

Status words:
- Bed: Available · Held for booking · Occupied · On notice · Repair
- Visit: Requested · Confirmed · New time proposed · Completed · Declined · Expired
- Booking: Requested · Accepted (bed held) · Confirmed (paid) · Moved in · Moved out · Declined · Expired
- Freshness: "Updated today / yesterday / N days ago"; listings not confirmed in 7 days are hidden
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

- 8px grid. Page container (`page` utility): max 1280px, 56px side padding (20px on phones).
- Phone 360–767: one column, bottom navigation (Home · Search · Bookings · Account), sticky action bar.
- Tablet 768–1279: two columns; owner sidebar collapses to the top bar.
- Desktop ≥1280: search = left filters + list (map behind a button); listing = content + sticky
  booking card (340px). Owner console and admin: left sidebar, content max 1200px.
