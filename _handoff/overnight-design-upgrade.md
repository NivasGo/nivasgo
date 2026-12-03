# NivasGo overnight: brand, type, layout and product-language upgrade

You are working unattended overnight. Follow docs/PLAYBOOK.md and CLAUDE.md (H1 and H2 have no
exceptions). Goal: when I wake up, NivasGo looks and reads like a real, premium product on the
web (tenant site, owner console, admin), in the mobile app and in emails. This file is the
complete spec: everything you need is here.

## 0. How to work tonight

- One PR per numbered section below (sections 1–11), in order, each from the latest main.
- CI is the gate. Locally run only the tests for what you changed (`pnpm test:api:local`,
  `pnpm e2e:spec <spec>`), never the full e2e suite.
- Every wait has a time limit (rule 18): API tests 15 min, one spec 10 min, CI 40 min. If nothing
  new is printed for 10 minutes, stop it, save the last 50 lines and move on to the next section.
  Never sit idle.
- Merging:
  - Merge a PR yourself (merge commit) only when every check has finished green (H2) and it
    doesn't touch auth, money, privacy or authority access.
  - Sections 2 and 6 touch auth: label them needs-srini-review and don't merge them. Build the
    later sections on top of them where needed.
  - Don't merge PR #23 (permissions): it's waiting for my review.
- If a section is blocked, write the reason in its PR, label it `blocked`, and go on to the next.
- Evidence (H1): for every UI section, `local-fresh-` screenshots at 1440 px and 390 px of each
  changed screen, before and after, in the PR description. I judge by these.
- Last thing tonight: one report (15 lines max) listing each section, its PR, merged / waiting /
  blocked, and what needs me.

## 1. Design tokens and fonts (packages/ui-tokens)

Replace the current teal theme everywhere. No hard-coded colours or font sizes outside tokens.

Colours:

| Token          | Value   | Use                                                              |
| -------------- | ------- | ---------------------------------------------------------------- |
| ink            | #0E2236 | Text, headings, primary buttons, footer background               |
| ink-muted      | #4C5666 | Secondary text (passes 4.5:1 on white)                           |
| ink-subtle     | #6A7280 | Captions, placeholders (large or non-essential text only)        |
| accent         | #E2583E | Coral fills: logo step, small highlights. Never body text.       |
| accent-text    | #B63A22 | Coral text (type labels, step numbers)                           |
| available      | #1E7A46 | Only for "beds available" / availability. Nothing else is green. |
| danger         | #C62828 | Errors only                                                      |
| surface        | #FFFFFF | Page background (no cream, no beige)                             |
| surface-subtle | #F5F6F8 | Bands and panels                                                 |
| line           | #E6E7EA | Borders, dividers                                                |
| focus          | #2D4BE0 | Focus ring (2 px, offset 2 px)                                   |

Fonts (self-host the files; all are OFL from github.com/google/fonts, so add the licences):

- Headings: Anek Latin, variable, weight 600, font-stretch 106–112%. Telugu headings: Anek Telugu.
- Body and UI: Instrument Sans 400/500/600. Telugu body: Anek Telugu.
- Remove Inter, Sora and Noto Sans Telugu.
- Font stacks:
  - heading: 'Anek Latin','Anek Telugu',sans-serif
  - body: 'Instrument Sans','Anek Telugu',system-ui,sans-serif

Type scale (desktop / mobile, size/line-height):

| Role                       | Desktop             | Mobile |
| -------------------------- | ------------------- | ------ |
| display (home hero only)   | 64/66, stretch 112% | 40/44  |
| h1 (page titles)           | 44/50               | 30/36  |
| h2 (sections)              | 34/40, stretch 108% | 26/32  |
| h3 (card and panel titles) | 22/28, stretch 106% | 20/26  |
| lead                       | 18/28               | 17/26  |
| body                       | 16/24               | 16/24  |
| small                      | 14/20               | 14/20  |
| label                      | 13/18, weight 600   | 13/18  |

Rules:

- No uppercase letter-spaced labels.
- Prices use tabular numbers.
- Headings: weight 600, letter-spacing -0.01em; body letter-spacing 0.
- Add a CI check that fails on any font-size, font-family or hex colour outside the tokens in
  apps/web, apps/admin and apps/mobile.

Spacing and shape:

- 8 px grid; page container max 1280 px with 56 px side padding (20 px on mobile).
- Radius: 12 for inputs and small cards, 18 for listing cards and photos, 24–28 for large panels
  and the hero, full pill only for buttons and chips.
- Shadow only on the floating search bar and menus: 0 14px 44px rgba(9,16,30,.16).

Same tokens in the mobile app: Expo theme and fonts via expo-font.

## 2. Local and QA comfort: authenticator off (needs-srini-review)

- TOTP_REQUIRED setting, default true. False is allowed only when APP_ENV is development, test or
  staging. Production refuses to start with it false; test that.
- When it's off, the admin console shows a small banner: "Authenticator off (QA)". Seeded admin,
  support, finance and police logins then work with a password or mobile code alone.

## 3. Brand assets: logo (interim)

The final logo will come from a brand designer later. Until then, use this interim mark plus a
typeset name, built so it can be swapped by replacing files in one folder
(packages/ui-tokens/brand).

Mark (arched door with a keyhole, standing on a coral step), viewBox 0 0 48 50:

```svg
<svg xmlns="http://www.w3.org/2000/svg" viewBox="0 0 48 50" role="img" aria-label="NivasGo">
  <path fill-rule="evenodd" fill="#0E2236" d="M9 42V21a15 15 0 0 1 30 0v21zM24 18a5.6 5.6 0 0 1 2.6 10.56L28 37h-8l1.4-8.44A5.6 5.6 0 0 1 24 18z"/>
  <rect x="5" y="43" width="38" height="4" rx="2" fill="#E2583E"/>
</svg>
```

- **Lockup:** the mark at 30 px, a 10 px gap, then "NivasGo" in Instrument Sans 700, 24 px,
  letter-spacing -0.02em, colour ink. On dark backgrounds, mark and name are white; the step stays
  coral.
- **Files:** mark.svg, mark-white.svg, lockup.svg (name as outlined paths so it doesn't need the
  font), lockup-white.svg.
- **App icon:** 1024 px, navy #0E2236 background, white mark at 62% of the size; iOS and Android
  adaptive icon. Splash: navy with the white mark.
- **Favicon:** set (16, 32, 180, 192, 512) and the web manifest.
- **Email header:** lockup on white.
- Remove every old teal logo and icon.

## 4. Product language and structure

NivasGo is where people find a place to live: PGs, hostels, co-living, student housing, and more
types later. It is not a hotel and not only PGs.

- **Data:** property types in a lookup table (key, label_en, label_te, label_hi, icon, sort): pg,
  hostel, coliving, student_housing. Listings get a type (existing ones default to pg; owners can
  change it). "Who can stay" stays separate: women / men / anyone.
- **Search and URLs:** filter by type; pages like /pgs/hyderabad, /hostels/hyderabad,
  /co-living/hyderabad, /student-housing/hyderabad, plus /places/hyderabad for all types.
- **Words, everywhere** (web, owner console, admin, app, emails, SMS/WhatsApp templates; en + te):
  - Umbrella words: "place to live", "property", "room", "bed". Use the type name only where it's
    specific.
  - Owners: "property owner", "List your property", "Your property".
  - Never hotel words: no "tonight", "stay the night", "check-in/check-out" (keep "Move-in" and
    "Move-out").
  - Keep the existing glossary otherwise ("available", "Schedule visit", "Request to book",
    "Booking amount", "Pending rent").
- **Glossary:** update docs/design/README.md, and add a CI check that fails on "PG"/"PGs" in
  shared UI strings outside type labels and type pages.
- **Template re-registration:** list every changed SMS/WhatsApp template in
  docs/INDIA_DLT_TEMPLATE_INVENTORY.md, marked "re-register".

## 5. Header, footer and language switch (every web page)

Header, 72 px tall, white with a bottom line on scroll:

- Left: lockup, then a city switch pill (city name + chevron, border line, radius full).
- Right: Find a place · For property owners · Help (body 16, weight 500), then the language menu,
  then "Log in" (text button), then "Sign up" (ink pill button).
- Language menu: a globe icon + current language + chevron. Options: English, తెలుగు, हिन्दी.
  Hindi can fall back to English strings for now, but the switch must support three or more
  languages. No language links anywhere else on the page.
- Mobile: lockup + menu button; the menu sheet holds the nav, city, language, Log in and Sign up.

Footer, ink background, white text at 72% for links:

- Row 1, five columns:
  - Brand: the white lockup, the line "Verified places to live across Telangana and Andhra
    Pradesh, with real availability.", and App Store / Google Play badges (placeholder links
    until the apps are live).
  - Find a place: PGs, Hostels, Co-living, Student housing.
  - Property owners: List your property, Owner app, Pricing, Owner help.
  - Cities: Hyderabad, Vijayawada, Visakhapatnam (only cities that have places).
  - Help: Contact us, Safety, Grievance officer, Transparency report.
- Row 2, after a divider: "© 2026 NivasGo" on the left; "Terms · Privacy · Refunds" on the right.
  No language links in the footer.
- Mobile: columns stack as accordions.

## 6. Log in and sign up (web, owner, app; needs-srini-review)

Split layout on desktop: form on the left (max 440 px wide), a photo on the right
(docs/design/photos/room-white-linen.jpg) with three short reasons over a soft overlay:
"Verified places", "Real availability", "No brokerage". Mobile: form only, the photo as a slim
banner on top.

- **Log in:** title "Log in to NivasGo"; tabs "Mobile" | "Email". Mobile number with a +91
  prefix → "Send code". Email → email + password, show/hide, "Forgot password?". Below the form:
  "New to NivasGo? Sign up".
- **Sign up:**
  - The first step is a choice of two large cards: "I'm looking for a place" / "I own a property".
  - Then name, mobile (6-box code input with paste support and a 30-second resend timer), email
    (optional for tenants, required for owners) and password when an email is given.
  - One consent line: "I agree to the Terms and Privacy Policy" (both links).
- **Errors:** inline under the field, in danger red, with an icon. A disabled button says why
  ("Enter your mobile number").
- No awkward heading wraps; titles use h1 mobile sizes on phones.

## 7. Home page (web)

Layout top to bottom, with all photos from docs/design/photos and no people in any photo:

1. **Header** (section 5).
2. **Hero** (container width, height 560, radius 28):
   - Photo: room-two-beds-rug.jpg, with the overlay `linear-gradient(90deg, rgba(9,16,30,.74) 0%,
rgba(9,16,30,.5) 38%, rgba(9,16,30,.08) 64%, transparent 80%)` plus a bottom fade to 55%.
   - Display text in white: "Your place / in a new city." (two lines, line break after "place").
   - Lead text, max width 540: "PGs, hostels, co-living and student housing, each one verified,
     with real availability. Visit first, then book. No brokerage."
   - Above the search bar, type chips: All places (selected: white with ink text) · PG · Hostel ·
     Co-living · Student housing (unselected: rgba(9,16,30,.55) with white text and a white 35%
     border).
   - Search bar, white pill, 40 px from the bottom, with fields:
     - Where: "Area, landmark, college or office"
     - Who's staying: Anyone
     - Move in: Any time
     - Budget: Any budget
     - then a Search button (ink). Each field has a label (13 px, 600) and a value (16 px, muted).
3. **"Find the kind of place that suits you":** four photo tiles (height 200, radius 18, bottom
   gradient, white title 22 and subtitle 14):
   - PGs (room-green-two-beds): "Rooms with meals, close to work"
   - Hostels (room-bunks-window): "Shared rooms, warden on site"
   - Co-living (desk-laptop): "Private rooms, shared spaces"
   - Student housing (room-desk-bright): "Near colleges, study-friendly"
4. **"Available now near <area>":** subtitle "Owners update beds as residents move in and out.",
   a "See all places" outline button, then three listing cards (section 8 card).
5. **How it works panel** (surface-subtle, radius 24), three columns with coral numbers 01/02/03:
   - "Search with real availability"
   - "Schedule a visit"
   - "Request to book"
     (Keep the short explanations as in the current copy.)
6. **Property owners band** (ink, radius 24, photo building-balconies.jpg on the right half):
   - Label "For property owners" in coral.
   - Headline: "Fill beds faster, and run your property in one place."
   - Text: "Rooms and beds, visits, bookings, rent, residents and police verification, on the web
     and in an app in Telugu and English."
   - Buttons: "List your property" (white) and "See how it works" (outline).
7. **Footer** (section 5).

Never show empty states on home (no "No places yet" localities); hide areas without listings.

## 8. Search, listing cards and the listing page (web)

**Listing card:**

- Photo with height 230 and radius 18, and a "Verified" badge (white pill, top left).
- Below the photo:
  - Type · who in accent-text, 13/600 (e.g. "Hostel · Men").
  - Name (h3).
  - "Area · room summary" in muted 16.
  - Price row: "₹8,500 a month" (tabular, 18/600) on the left; "2 beds available" in the
    available colour on the right.
- Equal card heights in a row.

**Search page:**

- Search is broken; fix it first:
  - Typed text must match localities, landmarks, colleges, offices and aliases (e.g. "Hitech City"
    covers Madhapur, Kondapur and Gachibowli), tolerate typos (pg_trgm), and include nearby
    localities by distance.
  - Typing "Madhapur" must return the same places as choosing Madhapur from the list. Today it
    returns 2 vs 6.
- The heading follows the filters ("Hostels for men in Madhapur") with a count ("12 places · 31
  beds available").
- Active filters show as removable chips with "Clear all". Sort options: relevance, price, newest.
- Left filter column on desktop; a bottom sheet on mobile with "Show N places".
- e2e tests for every filter and for typed search (desktop and 390 px), including the cases above.

**Listing page:**

- Photo gallery: one large photo plus four smaller ones, "View all photos" opens a full-screen
  viewer.
- Title block with type · who, name, area and a verified badge.
- A sticky right column: price, beds available by room type, "Schedule visit" (ink) and "Request to
  book" (outline).
- Sections with h2 headings: Rooms & rent, Food, Amenities, House rules, Verification, Reviews,
  Location (fuzzed pin, as today).

## 9. Owner console and admin (web)

Same tokens, fonts and header style.

- **Layout:** a left sidebar (ink text on white, active item on surface-subtle with an ink bar)
  and content at max 1200 px.
- **Tables:** 14 px body, 44 px rows, sticky header, right-aligned tabular numbers.
- **Status pills:** available = green, pending = amber #B26A00 on #FFF4E0, issues = danger. Every
  pill has a text label, never colour alone.
- **Sizes and states:** forms use the same 12 px radius inputs and inline errors. Empty states
  have one line of explanation and the next action button.
- Admin keeps the "Authenticator off (QA)" banner from section 2 when it applies.

## 10. Mobile app (Expo)

- Same tokens and fonts (expo-font), and the app icon and splash from section 3.
- **Tenant:** home with the type chips and search, cards like section 8, and a listing page with
  a sticky bottom bar (price + "Schedule visit").
- **Owner mode:** the Today screen and bed map restyled on the tokens.
- **Telugu:** check every Telugu screen with Anek Telugu at 16 px minimum for body; no clipped
  vowel signs (test the longest strings).
- Screenshots from the iOS simulator or Android emulator if you can run one tonight. If not, say
  "no screenshot" and why (H1), and don't fake it.

## 11. Seed data, emails and the final fidelity pass

- **Seed data (local and QA only, never production):**
  - 30+ places across Hyderabad (Madhapur, Gachibowli, Kondapur, Ameerpet, Kukatpally, Begumpet,
    SR Nagar, Dilsukhnagar), Vijayawada and Visakhapatnam.
  - All four types, realistic and varied names (no repeated prefixes), varied rents (₹4,500–
    ₹18,000) and room types.
  - Photos matched to type: bunks for hostels, desks for student housing, private rooms for
    co-living.
  - Reviews spread naturally.
- **Emails:** one HTML layout (lockup header, 16 px body, ink buttons, footer with legal links)
  for every template; plain-text versions kept. Preview each one in Mailpit and screenshot it.
- **Fidelity pass:**
  - Screenshot every web screen and the main app screens at 1440 and 390.
  - Check each one against this spec: alignment to the grid, sizes on the scale, words in the
    glossary, no empty states on home, photos that match their text.
  - Write docs/design/FIDELITY.md with what you checked and fixed, and anything left open.

## Final report (15 lines max)

For each section: PR link, merged / waiting for me / blocked (and why). Then what needs me:
reviews (2, 6, #23), decisions, and template re-registration. Main-branch CI runs for each merge
(rule 41).
