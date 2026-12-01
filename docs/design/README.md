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

| Token | Value | Use |
|---|---|---|
| `teal-700` (primary) | `#0F5C55` | Primary buttons, links, selected states |
| `teal-50` | `#E8F1EF` | Selected chip, Verified badge background (text `#0B4540`) |
| `teal-900` | `#0F2E2B` | Owner console sidebar |
| `available` | `#1F7A45` text, `#1F8A4C` dot | "N beds available" |
| `warn-bg` / `warn-text` | `#FDF3E4` / `#6B4206` | Bed held, payment due, expiring |
| `marigold` | `#E8913A` | Progress, star ratings (fills only, never body text) |
| `danger` | `#B42318` | Errors, expired, destructive |
| `ink-900` / `ink-600` | `#1B1F24` / `#6B7078` | Body / secondary text |
| `line` | `#ECEAE4` (borders) `#DEDBD3` (inputs) | Dividers, inputs |
| `ground` | `#FFFFFF` pages, `#F7F6F2` list backgrounds | |
| `authority-navy` | `#1F3A5F` | Authority portal chrome only |
| `admin-ink` | `#16191E` | Admin sidebar only |
| Radius | 8px controls, 10–12px cards, 999px chips | |

## Type

- **Inter** for everything; **Noto Sans Telugu** for Telugu (line-height 1.6).
- Page title 22–30px/700 · section title 16–20px/700 · body **14px**/400 · caption 12px · never below 11px.
- Prices bold, 15–22px. Weights: 400 / 500 / 600 / 700 only.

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

- Phone 360–767: one column, bottom navigation (Home · Search · Bookings · Account), sticky action bar.
- Tablet 768–1279: two columns; owner sidebar collapses to icons.
- Desktop ≥1280: 1200–1240px container; search = left filters + list (map behind a button);
  listing = content + sticky booking card (340px).
