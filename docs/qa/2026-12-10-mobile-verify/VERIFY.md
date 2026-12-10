# Mobile verify: photo editor, 4:3 tenant photos, backfill (2026-12-10)

Checked after #169 to #172 (main a5393b3). Every screenshot below was opened and looked at.
Paths are relative to this folder. Local QA stack (`pnpm local:up`), demo data.

- App: Android emulator Pixel 6, API 34 (1080x2400), release APK, Maestro flows in `apps/mobile/.maestro/`.
- Web: Playwright at 360 and 390 wide, English (en) and Telugu (te), script `packages/e2e/shots/mobile-verify.shots.ts`
  (evidence only, not run in CI). Each web shot is audited for sideways scroll, targets under 44px, text under 13px,
  elements past the right edge: `web/audit.jsonl`. Result: no sideways scroll, no text under 13px, nothing past the edge.

## Part A: app (emulator, 1080x2400)

| Screen                                    | Lang | Screenshot                                                                         | What was seen                                                                                             |
| ----------------------------------------- | ---- | ---------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------- |
| Owner Today, "We fitted your photos" card | en   | app/mv-photo-1-today-fitted.png                                                    | Card with Check crops button, 44px+, sits under the property chips, not hidden by the tab bar             |
| Check crops list                          | en   | app/mv-photo-2-check-crops.png                                                     | 4:3 previews, "10 of 12 checked", Checked badge and Adjust per photo                                      |
| Editor open                               | en   | app/mv-photo-3-editor.png                                                          | Crop frame 4:3, thumbnail strip, Zoom/Straighten/Rotate, Crop/Adjust/Tag tabs. Save greyed until a change |
| Drag crop                                 | en   | app/mv-photo-4-crop-dragged.png                                                    | Frame moved, Save turns active, pending-review note shown                                                 |
| Zoom                                      | en   | app/mv-photo-5-zoom.png                                                            | 315% shown in the label                                                                                   |
| Rotate 90                                 | en   | app/mv-photo-6-rotated.png                                                         | Photo rotated, frame re-fitted, tall-photo note shown                                                     |
| Straighten                                | en   | app/mv-photo-7-straighten.png                                                      | 4.5 degrees shown                                                                                         |
| Switch to another photo                   | en   | app/mv-photo-8-other-photo.png                                                     | Photo 2 of 12 loads with its own crop                                                                     |
| Back to first photo                       | en   | app/mv-photo-9-back-edits-kept.png                                                 | Zoom 315% and 4.5 degrees kept                                                                            |
| Adjust tab, warning                       | en   | app/mv-photo-10-adjust-tab.png                                                     | Amber "small and may look blurry" warning, "You can still save", Auto-fix, Brightness                     |
| Auto-fix                                  | en   | app/mv-photo-11-autofix.png                                                        | Auto-fix turns primary (on)                                                                               |
| Tag tab                                   | en   | app/mv-photo-12-tag-tab.png                                                        | Room/Bathroom/Food/Building/Other, Cover                                                                  |
| Close asks first                          | en   | app/mv-photo-13-discard-asks.png                                                   | "Close without saving your changes?" Keep editing / Discard changes                                       |
| Saved, back on Check crops                | en   | app/mv-photo-14-saved.png                                                          | Returns to the list                                                                                       |
| Photos list after save                    | en   | app/mv-photo-15-waiting-for-review.png                                             | "Waiting for review. The current photo stays live until the new one is approved."                         |
| Gallery: Photos list                      | en   | app/mv-gallery-1-photos.png                                                        | Add photos button                                                                                         |
| Gallery: system picker                    | en   | app/mv-gallery-2-picker.png                                                        | Android 14 photo picker with the two fixtures                                                             |
| Gallery: two picked                       | en   | app/mv-gallery-3-picked.png                                                        | Both selected, Add (2)                                                                                    |
| New upload, tall portrait                 | en   | app/mv-gallery-4-editor-tall.png                                                   | Editor opens on the new photo, best 4:3 part chosen, tall note                                            |
| New upload, 3600x2400 landscape           | en   | app/mv-gallery-5-editor-landscape.png                                              | Downscaled, fits the frame                                                                                |
| Saved uploads                             | en   | app/mv-gallery-6-saved.png                                                         | Both listed "Waiting for review"                                                                          |
| Owner Today                               | te   | app/mv-photo-te-1-today.png                                                        | Card and button fit, no clipping                                                                          |
| Check crops                               | te   | app/mv-photo-te-2-check-crops.png                                                  | Fits at 1080 wide                                                                                         |
| Editor crop / Adjust / Tag                | te   | app/mv-photo-te-3-editor-crop.png, te-4-adjust, te-5-tag                           | Labels fit, tabs not truncated                                                                            |
| Close asks                                | te   | app/mv-photo-te-6-discard-asks.png                                                 | Dialog buttons fit                                                                                        |
| Photos list                               | te   | app/mv-photo-te-7-photos-list.png                                                  | Status text wraps cleanly                                                                                 |
| Tenant search                             | en   | app/mv-tenant-photos-1-search.png, 2-search-scrolled                               | Cards 4:3, photo fills the frame, no bars                                                                 |
| Tenant listing and carousel               | en   | app/mv-tenant-photos-3-listing.png, 4-carousel-swiped                              | 4:3 photos, swipe moves to the next photo                                                                 |
| Shortlist                                 | en   | app/mv-tenant-photos-5-shortlist.png                                               | Saved card 4:3                                                                                            |
| Account, language switch                  | te   | app/mv-tenant-photos-6-account-te.png                                              | Switches to Telugu                                                                                        |
| Search, shortlist, listing, carousel      | te   | app/mv-tenant-photos-7-search-te.png, 8-shortlist-te, 9-listing-te, 10-carousel-te | 4:3, Telugu text fits                                                                                     |

## Part B: web (360 and 390, en and te)

Each row exists at 360 and 390 and in en and te (4 files per name, file names `<name>-<lang>-<width>.png`).

| Screen                                                          | Screenshot name                                                                                                            | What was seen                                                                              |
| --------------------------------------------------------------- | -------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------------ |
| Owner Today, fitted-photos card                                 | web/owner-today-fitted                                                                                                     | Card and Check crops button fully visible above the bottom bar                             |
| Check crops (top, full page)                                    | web/owner-check-crops, owner-check-crops-full                                                                              | 4:3 previews, Checked/Adjust, no sideways scroll                                           |
| Editor open, dragged, zoom, rotated, straighten                 | web/owner-editor-open, -dragged, -zoom, -rotated, -straighten                                                              | Crop stage works by drag and sliders; Rotate 90 refits                                     |
| Editor Adjust (auto-fix, brightness), Tag                       | web/owner-editor-adjust, owner-editor-tag                                                                                  | Warning, Auto-fix, Brightness readable; tag chips 44px                                     |
| Editor bottom (Save bar)                                        | web/owner-editor-bottom                                                                                                    | Save and tabs reachable, not behind the bottom bar                                         |
| Add photos: before, 3600x2400, tall portrait, back, save, after | web/owner-listing-before, owner-add-1-big, owner-add-2-tall, owner-add-3-back, owner-add-4-save, owner-add-5-listing-after | Multi-photo add works, edits kept when switching, saved photos listed "Waiting for review" |
| Re-edit waiting                                                 | web/owner-reedit-waiting-en-390.png                                                                                        | Existing photo shows its pending re-edit note                                              |
| Admin photo queue, before and after approve                     | web/admin-photos-en-390.png, admin-photos-full-en-390.png, admin-photos-approved-en-390.png                                | Re-edit appears, "Looks good" approves, card leaves the queue                              |
| Tenant search                                                   | web/tenant-search                                                                                                          | Cards 4:3, no bars                                                                         |
| Tenant listing (top, full)                                      | web/tenant-listing, tenant-listing-full                                                                                    | Gallery 4:3, sticky booking card visible                                                   |
| Lightbox                                                        | web/tenant-lightbox                                                                                                        | Opens full photo, close button 44px                                                        |
| Shortlist, bookings                                             | web/tenant-shortlist, tenant-bookings                                                                                      | 4:3 cards, Telugu fits                                                                     |

## Problems found

Fixed in this PR:

1. Web editor, one photo: Save was a secondary (outline) button; now primary for a single photo
   (`apps/web/src/components/owner/PhotoEditor.tsx`). Seen in web/owner-editor-bottom-en-390.png (before).
   Not re-shot after the fix (small class change).

Open, needs a design decision (not changed): 2. Web editor on phones: the crop stage scrolls out of view while dragging the Zoom/Straighten sliders, so the owner
cannot see the crop while adjusting. Seen in web/owner-editor-zoom-en-390.png and owner-editor-straighten-en-360.png. 3. Web and app editor footer (tabs + sliders + notes) takes 25 to 30 percent of the screen at 360 wide.
See web/owner-editor-bottom-en-360.png. 4. Admin queue does not tell a re-edit from a brand-new photo and has no before/after. See web/admin-photos-en-390.png. 5. Tenant search/listing card name links are under 44px high (not photo work). See web/audit.jsonl (`small`).

## Not checkable

- "Photo can't be edited" state in the app: the emulator Photos list did not list the photo I cleared (master removed in
  the DB), so the blocked editor could not be reached; covered by unit tests, not by a screenshot.
- Real camera, EXIF-rotated phone photos and real gallery libraries: the emulator has only the two fixtures.
- Web re-shoot after the Save button fix, and the app run on a physical phone.
