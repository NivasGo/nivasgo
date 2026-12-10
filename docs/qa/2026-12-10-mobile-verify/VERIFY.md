# Mobile verify: photo editor, 4:3 tenant photos, backfill (2026-12-10, second pass)

Checked after #169 to #172, then re-checked after the fixes in this PR. Every screenshot named here was opened and looked at.
Paths are relative to this folder. Local QA stack, demo data.

- App: Android emulator, Pixel 6, API 34 (1080x2400), release APK built from this branch, Maestro flows in `apps/mobile/.maestro/`.
- Web: Playwright at 360 and 390 wide, en and te, `packages/e2e/shots/mobile-verify.shots.ts` (evidence only, not run in CI).
  Each web shot is audited (`web/audit.jsonl`): no sideways scroll, no text under 13px in any shot.

## What changed after review (and the shot that shows it)

| #   | Problem seen                                                                                                                                           | Fix                                                                                                                                                                                                                                                          | Proof                                                                                                                                                                                                                                              |
| --- | ------------------------------------------------------------------------------------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ | -------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| 1   | Web editor on phones: crop stage scrolled away while using Zoom/Straighten/Adjust; footer note wrapped and "Save all" dropped to its own row in te-360 | Stage, thumbnails and "How it looks in search" stay pinned under the header on phones (<1024px); the save note moved into the body; footer is one row (Cancel is hidden under 640px, the header X asks first)                                                | web/owner-editor-zoom, -rotated, -straighten, -adjust, -bottom (all four widths/langs); web/owner-add-2-tall-te-360.png and owner-add-4-save-te-360.png show "Save photo" and "Save all (2)" on one 44px row                                       |
| 2   | App and web: zoom shrank the crop frame to a tiny box                                                                                                  | A large fixed 4:3 frame; the photo magnifies and moves behind it. Saved crop values and server geometry unchanged (same `@nivasgo/photo-edit` maths); new `panCentre` and `isAutoTallCrop`, with unit tests for zoom 2 at rotation 0/90/180/270 and clamping | app/mv-photo-3-editor.png, mv-photo-4-zoom.png, mv-photo-6-rotated.png (frame stays full width after zoom and rotate); web/owner-editor-zoom-en-360.png. `web/audit.jsonl` `drag-*`: a 40,30 px drag moves the photo exactly 40,30 and the frame 0 |
| 3   | "Cover" in Tag was a greyed dead button                                                                                                                | Already the cover: a clear "Cover photo ✓" badge (new key `pe.coverIs`, en + te, in REVIEW-te.md). Not the cover: normal "Make cover" button, which turns into "Cover photo ✓" when chosen                                                                   | app/mv-photo-12-tag-tab.png (badge), app/mv-gallery-4b-first-tag-make-cover.png ("Make cover"), app/mv-photo-te-5-tag.png (te), web/owner-editor-bottom-en-390.png                                                                                 |
| 4   | "This photo is tall, so we picked the best 4:3 part" appeared after the owner rotated a landscape photo                                                | Shown only for the untouched automatic crop of a tall master (`isAutoTallCrop`)                                                                                                                                                                              | app/mv-gallery-5-editor-second-tall.png (tall upload: note shown); mv-photo-6-rotated.png and mv-gallery-4c-first-turned.png (rotated: "Drag the photo..." instead)                                                                                |
| 5   | Web lightbox: tab bar showed around it and cut the last photo; tiny x                                                                                  | Full-screen on phones, sticky close button: 44px round target with an SVG cross                                                                                                                                                                              | web/tenant-lightbox-en-360.png, tenant-lightbox-end-en-360.png, tenant-lightbox-end-te-390.png                                                                                                                                                     |
| 6   | Black band over the status bar on every tenant app shot                                                                                                | Not an app bug, see below                                                                                                                                                                                                                                    | app/mv-tenant-photos-1-search.png vs old run                                                                                                                                                                                                       |

Item 6, evidence: the same `tenant-photos` flow, same screens, rerun on the new APK shows no 53px band. The earlier band
appeared only in one run (3:49 to 3:54 on the emulator clock); the owner flows before and after it had none. The status bar clock
is drawn by the system, and the band was drawn over it, so the app cannot have drawn it. A raw `adb screencap` outside Maestro
now shows only a ~3px black hairline at the very top on every app screen, owner and tenant alike (emulator display cutout setting,
`HideDisplayCutout` overlays). The app's `StatusBar` is set once in `app/_layout.tsx`, no tenant-specific code. I could not
reproduce the band, so nothing was changed; if it comes back on a real phone, it is worth a look there.

## App (emulator 1080x2400)

| Screen                                      | Lang | Screenshot                                                               | What I saw                                                                                                               |
| ------------------------------------------- | ---- | ------------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------ |
| Today, "We fitted your photos"              | en   | app/mv-photo-1-today-fitted.png                                          | Card and Check crops button above the tab bar                                                                            |
| Check crops                                 | en   | app/mv-photo-2-check-crops.png                                           | 4:3 previews, "12 of 14 checked", Checked and Adjust                                                                     |
| Editor open                                 | en   | app/mv-photo-3-editor.png                                                | Large 4:3 frame, thumbnails, notes, Zoom and Straighten, Save active (this photo has a saved re-edit at 315%)            |
| Zoom, drag, rotate, straighten              | en   | app/mv-photo-4-zoom.png, 5-crop-dragged, 6-rotated, 7-straighten         | Frame stays full width; photo moves, turns and magnifies behind it                                                       |
| Other photo and back                        | en   | app/mv-photo-8-other-photo.png, 9-back-edits-kept                        | Photo 2 has its own 150%; back on 1: 315% and 4.5 degrees kept                                                           |
| Adjust, warning, Auto-fix                   | en   | app/mv-photo-10-adjust-tab.png, 11-autofix                               | Amber "small and may look blurry" with "You can still save this photo"; Auto-fix turns dark (on)                         |
| Tag, cover                                  | en   | app/mv-photo-12-tag-tab.png                                              | Chips and the "Cover photo ✓" badge                                                                                      |
| Close asks                                  | en   | app/mv-photo-13-discard-asks.png                                         | "Close without saving your changes?", Keep editing / Discard changes                                                     |
| Saved, Photos list                          | en   | app/mv-photo-14-saved.png, 15-waiting-for-review                         | Back on Check crops; Photos list says "Waiting for review. The current photo stays live until the new one is approved."  |
| Add from gallery                            | en   | app/mv-gallery-1-photos.png to 3-picked                                  | Photos list, system picker with both fixtures, both picked                                                               |
| New uploads                                 | en   | app/mv-gallery-4-editor-first.png, 4b, 4c, 5-editor-second-tall, 6-saved | 3600x2400 first (note "Drag the photo..."); Make cover; turned; tall second (tall note); both saved "Waiting for review" |
| Owner in Telugu                             | te   | app/mv-photo-te-1-today.png to te-7-photos-list.png                      | All labels fit, tabs not truncated, "కవర్ ఫోటో ✓" badge, dialog buttons fit                                                 |
| Tenant search, listing, carousel, shortlist | en   | app/mv-tenant-photos-1-search.png to 5-shortlist                         | 4:3 cards with no bars; carousel swipes; shortlist shows a 4:3 card (a listing was saved first)                          |
| Tenant in Telugu                            | te   | app/mv-tenant-photos-6-account-te.png to 10-carousel-te                  | Telugu fits; shortlist card 4:3                                                                                          |

## Web (360 and 390, en and te; `<name>-<lang>-<width>.png`)

| Screen                                                               | Name in web/                                                                                                                | What I saw                                                                                                     |
| -------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------- |
| Today card; Check crops (top and full page)                          | owner-today-fitted, owner-check-crops, owner-check-crops-full                                                               | Unchanged and fine                                                                                             |
| Editor open, dragged, zoom, rotated, straighten, adjust, tag, bottom | owner-editor-*                                                                                                              | Stage pinned, controls scroll below it at 360 and 390; Cover badge; one-row footer; the Save button is primary |
| Add photos (3600x2400, tall portrait)                                | owner-listing-before, owner-add-1-big to 5-listing-after                                                                    | Two photos, switch keeps edits, Save photo and Save all (2) on one row in en and te                            |
| Re-edit, admin queue                                                 | owner-reedit-waiting-en-390, admin-photos-en-390, admin-photos-full-en-390, admin-photos-approved-en-390                    | Re-edit waits; "Looks good" approves                                                                           |
| Tenant search, listing, lightbox, shortlist, bookings                | tenant-search, tenant-listing, tenant-listing-full, tenant-lightbox, tenant-lightbox-end, tenant-shortlist, tenant-bookings | 4:3 cards; lightbox full screen with a visible close; shortlist shows a card                                   |

## For Srini (listed, not changed)

- The admin photo queue has no re-edit marker and no before/after (web/admin-photos-en-390.png).
- Search-card name links are under 44px high (`small` in web/audit.jsonl).
- "Who" filter chip is clipped by "More filters" at 360 (app/mv-tenant-photos-1-search.png; web/tenant-search-en-360.png).
- Telugu "Any budget" is truncated in the search box at 360 (web/tenant-search-te-360.png).
- "Distance from: Add your office or college" wraps into an awkward 2-column block at 360.
- A raw "tenant" role string shows on the Telugu app Account screen (app/mv-tenant-photos-6-account-te.png).
- The tenant app tab bar has no icons or active-tab highlight, unlike the owner bar (app/mv-tenant-photos-3-listing.png vs mv-photo-2-check-crops.png).

## Could not check

- The "photo can't be edited" screen in the app (the photo I cleared in the DB never showed in the emulator's list); unit tests only.
- A physical phone, a real camera, EXIF-rotated photos.
- Web editor at 360 with the on-screen keyboard (Playwright has none).
- The black band (item 6): not reproduced.
