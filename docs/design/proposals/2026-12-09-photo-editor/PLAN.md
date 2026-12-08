# Owner photo editor and one 4:3 photo shape: technical plan (not built)

Status: proposal for Srini's approval with the designs in this folder. Nothing is built until he approves.

## Today

`app/photos.py` strips metadata, resizes to at most 1600 px on the longest side and keeps the original aspect ratio.
`_process_photo` writes `photos/<id>.webp` plus thumb and card copies to the docs bucket, deletes the raw upload, and
approval copies the photo to the media bucket. Portrait and landscape photos therefore show at different shapes:
search crops them with CSS, and the gallery letterboxes them.

## Proposal

1. **One platform ratio, 4:3 landscape** (`PHOTO_RATIO = 4/3` in `app/photos.py`, mirrored in `@nivasgo/ui-tokens`).
   The search grid card is already 4:3. The list card changes from 10:7 (300×210) to 4:3 (280×210). The gallery and
   the app carousel use 4:3 boxes with no letterboxing.
2. **Edits are parameters, never pixels from the browser.** The client only previews; the server renders. Stored per
   photo (new columns on `photos`, one migration):
   - `crop` (x, y, w, h as fractions of the master, CHECK: inside 0..1 and w/h ≈ 4:3 of the master's pixels);
   - `rotation` (0/90/180/270), `straighten` (−10..10 degrees), `brightness` and `contrast` (−50..50), `auto_fix`;
   - `edit_version` (integer, +1 per save), `edited_at`, and `crop_checked` (false for auto-cropped photos until the
     owner says "Looks good").
3. **Master kept private.** On upload the server keeps a clean master: EXIF and location stripped, orientation
   applied, at most 2400 px on the longest side, WebP. It lives at `masters/<id>.webp` in the **docs** bucket,
   private and never public, so the owner can re-crop without uploading again. The raw upload is still deleted at
   once (it carries EXIF).
4. **Server render.** `app/photos.py: render(master, edits)` applies the transforms in order: rotate, straighten,
   crop, brightness/contrast (auto-fix = autocontrast plus a mild exposure lift), then resize to full (1600×1200),
   card and thumb, all WebP 4:3. It is the same function for upload, re-edit, backfill and seed/demo photos, as
   CLAUDE.md requires.
5. **Re-edit sends the photo back to review.** Saving new edits on an approved photo renders a new version that
   goes to `pending` with "Edited by the owner". The old approved version stays public until the new one is
   approved, so the listing never loses its photo. Moderators see before and after.
6. **Smart default crop** (server, deterministic): the 4:3 window with the most edge detail (Pillow
   `ImageFilter.FIND_EDGES` energy). It is centred vertically for portrait photos and biased slightly upward,
   because ceilings matter less than beds. The client gets it as the initial crop.
7. **Quality warnings** (server and client, warn only): too small (< 1200 px wide after the crop), too dark (mean
   luminance < 70/255), blurry (variance of a Laplacian below a threshold tuned on the demo set). Each comes with
   its reason; nothing is ever blocked.
8. **Editor UI**: web (owner console, canvas preview) and app (owner mode). A pure JS preview of the same
   parameters, with no image upload of the edited pixels. API: the existing owner `edit_photo` route
   (`properties.manage`, operator-scoped, audit row) gains the edit fields and returns the new state.
9. **Existing photos (backfill job, worker)**: for every photo without a master, take its current full image as
   the master (1600 px, so less room to re-crop), apply the smart crop, render the 4:3 sizes, set
   `crop_checked = false`, and re-publish approved photos without a new review (an automatic crop, no content
   change). Owners see "Check crops" until every photo is checked. It runs in batches with a cursor, can resume,
   and is idempotent.
10. **Folded in**:
    - A one-time job that makes thumb/card for photos approved before #165 (`has_variants = false`), which the
      backfill above covers.
    - Review photos get the sizes too: `app/photos.py` variants plus `thumb_url`/`card_url` in the review
      response models and `srcset` on web.

## Tests

- Render: each edit, the order of transforms, the ratio is always 4:3, no EXIF in any output.
- API: operator scoping (another operator → 404), audit row, re-edit → pending with the old version still
  public, CHECK constraints on edits.
- Backfill: idempotent, resumable.
- E2E: the owner crops a portrait photo, saves, the moderator approves, search shows the 4:3 crop.
- On-screen checks at 360/390/768/1440 in English and Telugu.

## PRs and estimate

| PR | What | Agent |
| --- | --- | --- |
| 1 | Migration + `render()` + masters + smart crop + quality checks + edits API + tests | builder (Sonnet), I review |
| 2 | Web editor (owner console) + "Check crops" prompt and view | builder |
| 3 | App editor (owner mode) | builder |
| 4 | Tenant side 4:3 everywhere (search list card, gallery, app carousel) + review photo sizes | builder |
| 5 | Backfill job (existing photos, pre-#165 sizes), run on the local stack, before/after screenshots | builder |

Five PRs, built one after another, about one working day of agent time in all. A PR waits only on CI and on its
on-screen check. Costs nothing extra to run: rendering happens in the API/worker containers already budgeted (a
12 MP render was measured inside the api limit in #164).

## Srini's decisions (2026-12-09, approved)

1. Ratio **4:3**; the search list card changes to 4:3.
2. Re-editing an approved photo sends it **back to review**; the old version stays live until the new one is approved.
3. The backfill **publishes automatic crops without review**, and owners get the "Check crops" prompt.
4. **Keep the private master.** It is deleted with the photo and in the owner data-erasure flow, with tests for both.
5. **App: one Save** for the batch. Edits persist when switching photos; ✕ asks before discarding unsaved edits.

Changes to the mockups (build these, not the mockup):
- Quality warnings in plain words, no pixel numbers (en + te; the Telugu still needs native review). For example
  "This photo is small and may look blurry. A photo taken closer or with more light will look better."
- Web and app downscale to 2400 px on the longest side before uploading; the server pipeline is unchanged.
- The web editor dims the photo outside the crop frame.
- A checked photo shows no "Looks good" (only "Checked" and "Adjust").

## Polish noted on the mockups (for the build, not a design change)

- Web editor: dim the part of the photo outside the crop frame (the 1440 mockup shows it at full brightness).
- Check crops: a checked photo shows "Checked" and "Adjust" only (the mockup still shows a "Looks good" link).
