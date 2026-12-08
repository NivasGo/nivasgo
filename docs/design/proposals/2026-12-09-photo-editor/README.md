# Owner photo editor and 4:3 photos: design proposal (2026-12-09)

For Srini's approval. Design only: nothing here is built, and `docs/design/APPROVED.md` is not changed.
Mockups are static HTML using the real tokens (`tokens.css` is the generated `@theme` block of
`packages/ui-tokens`; fonts Baloo 2 / Hind and Baloo Tammudu 2 / Hind Guntur) and the demo photos in
`docs/design/photos`. Re-render with `node build.mjs` (needs Playwright; set `PW` to its `index.mjs`).
The owner console's side menu is trimmed to a few rows in the mockups.

## What is proposed

1. **One shape for tenants: 4:3 everywhere.** Search grid card (already 4:3), search list card (10:7 / 300x210
   becomes 4:3: 280x210 on desktop, full-width 4:3 on phones), listing gallery (main 4:3 plus four 4:3 thumbs; on
   phones main plus a row of four thumbs) and the app carousel. The crop is chosen once by the owner, so tall
   photos stop losing the bed to a centre crop and every surface shows the same picture.
2. **Owner editor** opens after picking one or many photos (web: dialog from 1280, full panel below; app: full
   screen). A strip of the picked photos, the selected one large with a locked 4:3 frame (smart default crop,
   drag to pan, Zoom), Rotate 90°, Straighten (suggested range -15° to +15°), Brightness, Contrast, one-tap
   Auto-fix, Room tag from the existing list, Make cover. Warnings carry their reason and never block saving.
   Save photo / Save all, Cancel; saved photos go to the existing "Waiting for review" state.
3. **Existing photos**: a prompt on Today and Listing & photos ("Check crops") leads to a grid of the auto-cropped
   photos, each with Looks good / Adjust (opens the editor). The prompt goes away when every photo is checked.

## Images

- `png/1-after-save-waiting-1440-en.png`: Listing & photos after saving: two new photos show the existing "Waiting for review" state (1440px, English)
- `png/1-after-save-waiting-1440-te.png`: Listing & photos after saving: two new photos show the existing "Waiting for review" state (1440px, Telugu)
- `png/1-after-save-waiting-390-en.png`: Listing & photos after saving: two new photos show the existing "Waiting for review" state (390px, English)
- `png/1-after-save-waiting-390-te.png`: Listing & photos after saving: two new photos show the existing "Waiting for review" state (390px, Telugu)
- `png/1-web-editor-portrait-1440-en.png`: Owner editor, web: portrait photo cropped to 4:3 (smart default), strip of 4 picked photos, Crop/Adjust/Tag, "How it looks in search" (1440px, English)
- `png/1-web-editor-portrait-1440-te.png`: Owner editor, web: portrait photo cropped to 4:3 (smart default), strip of 4 picked photos, Crop/Adjust/Tag, "How it looks in search" (1440px, Telugu)
- `png/1-web-editor-portrait-768-en.png`: Owner editor, web: portrait photo cropped to 4:3 (smart default), strip of 4 picked photos, Crop/Adjust/Tag, "How it looks in search" (768px, English)
- `png/1-web-editor-portrait-768-te.png`: Owner editor, web: portrait photo cropped to 4:3 (smart default), strip of 4 picked photos, Crop/Adjust/Tag, "How it looks in search" (768px, Telugu)
- `png/1-web-editor-warning-1440-en.png`: Owner editor, web: too-small and too-dark warnings (warn, never block), Auto-fix, Save photo / Save all (1440px, English)
- `png/1-web-editor-warning-1440-te.png`: Owner editor, web: too-small and too-dark warnings (warn, never block), Auto-fix, Save photo / Save all (1440px, Telugu)
- `png/1-web-editor-warning-768-en.png`: Owner editor, web: too-small and too-dark warnings (warn, never block), Auto-fix, Save photo / Save all (768px, English)
- `png/1-web-editor-warning-768-te.png`: Owner editor, web: too-small and too-dark warnings (warn, never block), Auto-fix, Save photo / Save all (768px, Telugu)
- `png/2-app-editor-adjust-360-en.png`: App editor (owner mode), Adjust tab: warnings, Auto-fix, Brightness, Contrast (360px, English)
- `png/2-app-editor-adjust-360-te.png`: App editor (owner mode), Adjust tab: warnings, Auto-fix, Brightness, Contrast (360px, Telugu)
- `png/2-app-editor-adjust-390-en.png`: App editor (owner mode), Adjust tab: warnings, Auto-fix, Brightness, Contrast (390px, English)
- `png/2-app-editor-adjust-390-te.png`: App editor (owner mode), Adjust tab: warnings, Auto-fix, Brightness, Contrast (390px, Telugu)
- `png/2-app-editor-crop-360-en.png`: App editor (owner mode), Crop tab: portrait photo, Zoom, Straighten, Rotate 90°, 44px thumb strip, Save (360px, English)
- `png/2-app-editor-crop-360-te.png`: App editor (owner mode), Crop tab: portrait photo, Zoom, Straighten, Rotate 90°, 44px thumb strip, Save (360px, Telugu)
- `png/2-app-editor-crop-390-en.png`: App editor (owner mode), Crop tab: portrait photo, Zoom, Straighten, Rotate 90°, 44px thumb strip, Save (390px, English)
- `png/2-app-editor-crop-390-te.png`: App editor (owner mode), Crop tab: portrait photo, Zoom, Straighten, Rotate 90°, 44px thumb strip, Save (390px, Telugu)
- `png/3-tenant-4x3-1440-en.png`: Tenant side, all 4:3: grid card, list card (was 10:7), gallery main + thumbs (1440px, English)
- `png/3-tenant-4x3-1440-te.png`: Tenant side, all 4:3: grid card, list card (was 10:7), gallery main + thumbs (1440px, Telugu)
- `png/3-tenant-4x3-390-en.png`: Tenant side, all 4:3: grid card, list card (was 10:7), gallery main + thumbs, plus app carousel (390px, English)
- `png/3-tenant-4x3-390-te.png`: Tenant side, all 4:3: grid card, list card (was 10:7), gallery main + thumbs, plus app carousel (390px, Telugu)
- `png/3-tenant-4x3-768-en.png`: Tenant side, all 4:3: grid card, list card (was 10:7), gallery main + thumbs (768px, English)
- `png/3-tenant-4x3-768-te.png`: Tenant side, all 4:3: grid card, list card (was 10:7), gallery main + thumbs (768px, Telugu)
- `png/3-tenant-before-after-1440-en.png`: Before (today) and after (4:3) for a listing with portrait and landscape photos (1440px, English)
- `png/3-tenant-before-after-1440-te.png`: Before (today) and after (4:3) for a listing with portrait and landscape photos (1440px, Telugu)
- `png/3-tenant-before-after-390-en.png`: Before (today) and after (4:3) for a listing with portrait and landscape photos (390px, English)
- `png/3-tenant-before-after-390-te.png`: Before (today) and after (4:3) for a listing with portrait and landscape photos (390px, Telugu)
- `png/4-existing-check-crops-1440-en.png`: Check view: grid of auto-cropped photos, Looks good / Adjust, progress (1440px, English)
- `png/4-existing-check-crops-1440-te.png`: Check view: grid of auto-cropped photos, Looks good / Adjust, progress (1440px, Telugu)
- `png/4-existing-check-crops-390-en.png`: Check view: grid of auto-cropped photos, Looks good / Adjust, progress (390px, English)
- `png/4-existing-check-crops-390-te.png`: Check view: grid of auto-cropped photos, Looks good / Adjust, progress (390px, Telugu)
- `png/4-existing-listing-prompt-1440-en.png`: Listing & photos with the same prompt above the photo block (1440px, English)
- `png/4-existing-listing-prompt-1440-te.png`: Listing & photos with the same prompt above the photo block (1440px, Telugu)
- `png/4-existing-listing-prompt-390-en.png`: Listing & photos with the same prompt above the photo block (390px, English)
- `png/4-existing-listing-prompt-390-te.png`: Listing & photos with the same prompt above the photo block (390px, Telugu)
- `png/4-existing-today-prompt-1440-en.png`: Owner Today with the "We fitted your photos" prompt (1440px, English)
- `png/4-existing-today-prompt-1440-te.png`: Owner Today with the "We fitted your photos" prompt (1440px, Telugu)
- `png/4-existing-today-prompt-390-en.png`: Owner Today with the "We fitted your photos" prompt (390px, English)
- `png/4-existing-today-prompt-390-te.png`: Owner Today with the "We fitted your photos" prompt (390px, Telugu)

## Draft copy (draft, not in @nivasgo/i18n yet)

Reused as they are from `@nivasgo/i18n`: Room, Bathroom, Food, Building, Other, What the photo shows, Cover,
Make cover, Waiting for review, Approved, Delete, "Photos ({count} of 20)", the photos help text, "Listing & photos".

| Key (draft) | English | Telugu |
|---|---|---|
| `editor.title` | Edit photos | ఫోటోలను సరిచేయండి |
| `editor.count` | Photo {n} of {total} | ఫోటో {n} / {total} |
| `editor.picked` | Photos to add ({n}) | జోడించే ఫోటోలు ({n}) |
| `editor.edit` | Edit photo | ఫోటోను సరిచేయండి |
| `editor.addMore` | Add more | ఇంకా జోడించండి |
| `crop.title` | Crop to 4:3 | 4:3 షేప్‌కు కత్తిరించండి |
| `crop.help` | Drag the photo to choose what shows. Every photo is shown in this shape. | ఫోటోను లాగి, కనిపించాల్సిన భాగాన్ని ఎంచుకోండి. అన్ని ఫోటోలూ ఇదే ఆకారంలో కనిపిస్తాయి. |
| `crop.portrait` | This photo is tall, so we picked the best 4:3 part. Move it if you like. | ఈ ఫోటో నిలువుగా ఉంది, అందుకే 4:3లో బాగా కనిపించే భాగాన్ని మేమే ఎంచుకున్నాం. కావాలంటే మార్చండి. |
| `crop.preview` | How it looks in search | సెర్చ్‌లో ఇలా కనిపిస్తుంది |
| `tool.zoom` | Zoom | జూమ్ |
| `tool.rotate` | Rotate 90° | 90° తిప్పండి |
| `tool.straighten` | Straighten | నిటారుగా చేయండి |
| `tool.brightness` | Brightness | వెలుగు |
| `tool.contrast` | Contrast | కాంట్రాస్ట్ |
| `tool.autofix` | Auto-fix | ఆటో సరిచేయి |
| `tool.autofixHelp` | Fixes light and colour in one tap. You can still change it. | ఒక్క ట్యాప్‌తో వెలుగు, రంగులను సరిచేస్తుంది. తర్వాత మీరు మార్చుకోవచ్చు. |
| `tool.reset` | Reset | మొదటి స్థితికి |
| `tab.crop` | Crop | కత్తిరింపు |
| `tab.adjust` | Adjust | సరిచేయండి |
| `tab.tag` | Tag | ట్యాగ్ |
| `cover.is` | This is the cover photo | ఇదే కవర్ ఫోటో |
| `warn.small` | Too small: {w}×{h}. Photos look sharp from 1200 px wide. | చాలా చిన్నది: {w}×{h}. 1200 px వెడల్పు ఉంటే ఫోటో స్పష్టంగా కనిపిస్తుంది. |
| `warn.dark` | Too dark: the room may be hard to see. Try Auto-fix or raise Brightness. | చాలా చీకటిగా ఉంది, గది సరిగా కనిపించకపోవచ్చు. ఆటో సరిచేయి వాడండి లేదా వెలుగు పెంచండి. |
| `warn.blur` | Looks blurry: hold the phone steady, or retake it in good light. | అస్పష్టంగా ఉంది. ఫోన్‌ను స్థిరంగా పట్టుకొని, వెలుతురులో మళ్లీ తీయండి. |
| `warn.note` | You can still save this photo. | ఈ ఫోటోను అయినా సేవ్ చేయవచ్చు. |
| `warn.badge` | Check | చూడండి |
| `save.one` | Save photo | ఫోటోను సేవ్ చేయండి |
| `save.all` | Save all ({n}) | అన్నీ సేవ్ చేయండి ({n}) |
| `save.short` | Save | సేవ్ |
| `cancel` | Cancel | రద్దు చేయండి |
| `save.review` | After saving, each photo shows Waiting for review until our team approves it. | సేవ్ చేశాక, మా బృందం ఆమోదించే వరకు ప్రతి ఫోటో “సమీక్ష కోసం వేచి ఉంది” అని చూపిస్తుంది. |
| `fit.title` | We fitted your photos to the new shape. Check the crops. | మీ ఫోటోలను కొత్త ఆకారానికి సరిచేశాం. కత్తిరింపులు చూడండి. |
| `fit.why` | Search now shows every photo in 4:3. We chose the best part of each tall photo. | ఇకపై సెర్చ్‌లో ప్రతి ఫోటో 4:3 ఆకారంలో కనిపిస్తుంది. నిలువు ఫోటోలలో బాగా కనిపించే భాగాన్ని మేమే ఎంచుకున్నాం. |
| `fit.cta` | Check crops | కత్తిరింపులు చూడండి |
| `check.title` | Check crops | కత్తిరింపులు చూడండి |
| `check.help` | {n} photos were cut to 4:3. Tap Looks good, or Adjust to move the crop. | {n} ఫోటోలను 4:3కి కత్తిరించాం. బాగుంటే “బాగుంది” నొక్కండి, లేకపోతే “మార్చండి” నొక్కి సరిచేయండి. |
| `check.progress` | {done} of {n} checked | {n}లో {done} సరిచూశారు |
| `check.good` | Looks good | బాగుంది |
| `check.adjust` | Adjust | మార్చండి |
| `check.done` | Checked | సరిచూశారు |
| `check.back` | Back to Listing & photos | లిస్టింగ్ & ఫోటోలకు తిరిగి |

Annotation labels on the tenant and before/after images ("Before (today)...") are design notes, not product copy.
Telugu is a draft for native review (add to `REVIEW-te.md` when built).

## Decisions for Srini

1. **List card change**: 10:7 / 300x210 to 4:3 (taller cards on phones, slightly narrower image on desktop). OK?
2. **Existing photos**: auto-crop everything now and ask owners to check (shown), or leave old photos centre-cropped
   until an owner opens the editor?
3. **Originals**: keep the uncropped original so an owner can re-crop later (more storage, better editing), or
   store only the cropped result? The mockups assume the original is kept.
4. **Re-review**: does a changed crop send an already approved photo back to "Waiting for review"? Mockups show
   new photos only; a crop is a content change moderators may want to see.
5. **App Save**: in the app the top Save saves every edited photo of the batch (web has Save photo and Save all).
6. **Minimum size**: the warning uses 1200 px wide as the "sharp" threshold, as in the brief.
