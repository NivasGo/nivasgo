# Payments by UPI and online: design proposal (2026-12-11)

For Srini's approval, together with `PLAN.md` and ADR 0034. Design only: nothing here is built, and
`docs/design/APPROVED.md` is not changed. Mockups are static HTML using the real tokens (`tokens.css` is the
generated `@theme` block of `packages/ui-tokens`). Demo data: Indigo Co-living, owner Ramesh Kumar, tenant Kiran,
BK-HPG6U3 (booking amount ₹2,000), PY-7K2Q9M (rent ₹7,000). The QR is a drawn placeholder. Re-render with
`node docs/design/proposals/2026-12-11-payments/build.mjs` (writes `png/` and this README from `README.head.md`;
set `PW` to Playwright's `index.mjs` if it is not found).

Surfaces: screens 1 to 3 look like the tenant app at 360 and 390 and the tenant website at 1440. Screens 4 to 7
look like the owner console (phone: header and bottom bar; 1440: grouped sidebar, trimmed to a few rows). Screen 8
is the admin console (Menu button on phones, sidebar at 1440). Each screen shows two states where the plan asks
for them (3: waiting and not received; 5: reason sheet and late payment; 7: step 1 and waiting for the check).

## Images

- `png/1-pay-choose-360-en.png`: Tenant Pay: two big choices, Pay by UPI and Pay online, with the amount and what it is for (360px, English)
- `png/1-pay-choose-360-te.png`: Tenant Pay: two big choices, Pay by UPI and Pay online, with the amount and what it is for (360px, Telugu)
- `png/1-pay-choose-390-en.png`: Tenant Pay: two big choices, Pay by UPI and Pay online, with the amount and what it is for (390px, English)
- `png/1-pay-choose-390-te.png`: Tenant Pay: two big choices, Pay by UPI and Pay online, with the amount and what it is for (390px, Telugu)
- `png/1-pay-choose-1440-en.png`: Tenant Pay: two big choices, Pay by UPI and Pay online, with the amount and what it is for (1440px, English)
- `png/1-pay-choose-1440-te.png`: Tenant Pay: two big choices, Pay by UPI and Pay online, with the amount and what it is for (1440px, Telugu)
- `png/2-pay-upi-360-en.png`: Tenant Pay by UPI: payee and 'This should show as <UPI name>', amount, note to copy, Open UPI app, Show QR on phones (QR shown at once on 1440), Copy UPI ID, I've paid with optional UPI reference (360px, English)
- `png/2-pay-upi-360-te.png`: Tenant Pay by UPI: payee and 'This should show as <UPI name>', amount, note to copy, Open UPI app, Show QR on phones (QR shown at once on 1440), Copy UPI ID, I've paid with optional UPI reference (360px, Telugu)
- `png/2-pay-upi-390-en.png`: Tenant Pay by UPI: payee and 'This should show as <UPI name>', amount, note to copy, Open UPI app, Show QR on phones (QR shown at once on 1440), Copy UPI ID, I've paid with optional UPI reference (390px, English)
- `png/2-pay-upi-390-te.png`: Tenant Pay by UPI: payee and 'This should show as <UPI name>', amount, note to copy, Open UPI app, Show QR on phones (QR shown at once on 1440), Copy UPI ID, I've paid with optional UPI reference (390px, Telugu)
- `png/2-pay-upi-1440-en.png`: Tenant Pay by UPI: payee and 'This should show as <UPI name>', amount, note to copy, Open UPI app, Show QR on phones (QR shown at once on 1440), Copy UPI ID, I've paid with optional UPI reference (1440px, English)
- `png/2-pay-upi-1440-te.png`: Tenant Pay by UPI: payee and 'This should show as <UPI name>', amount, note to copy, Open UPI app, Show QR on phones (QR shown at once on 1440), Copy UPI ID, I've paid with optional UPI reference (1440px, Telugu)
- `png/3-waiting-360-en.png`: Tenant waiting for the owner to confirm (what happens next), and the Not received state with the reason, Pay again, Report a problem (360px, English)
- `png/3-waiting-360-te.png`: Tenant waiting for the owner to confirm (what happens next), and the Not received state with the reason, Pay again, Report a problem (360px, Telugu)
- `png/3-waiting-390-en.png`: Tenant waiting for the owner to confirm (what happens next), and the Not received state with the reason, Pay again, Report a problem (390px, English)
- `png/3-waiting-390-te.png`: Tenant waiting for the owner to confirm (what happens next), and the Not received state with the reason, Pay again, Report a problem (390px, Telugu)
- `png/3-waiting-1440-en.png`: Tenant waiting for the owner to confirm (what happens next), and the Not received state with the reason, Pay again, Report a problem (1440px, English)
- `png/3-waiting-1440-te.png`: Tenant waiting for the owner to confirm (what happens next), and the Not received state with the reason, Pay again, Report a problem (1440px, Telugu)
- `png/4-confirm-list-360-en.png`: Owner Payments to confirm with Received / Not received and the check hint (phones also show the Needs you now item on Today) (360px, English)
- `png/4-confirm-list-360-te.png`: Owner Payments to confirm with Received / Not received and the check hint (phones also show the Needs you now item on Today) (360px, Telugu)
- `png/4-confirm-list-390-en.png`: Owner Payments to confirm with Received / Not received and the check hint (phones also show the Needs you now item on Today) (390px, English)
- `png/4-confirm-list-390-te.png`: Owner Payments to confirm with Received / Not received and the check hint (phones also show the Needs you now item on Today) (390px, Telugu)
- `png/4-confirm-list-1440-en.png`: Owner Payments to confirm with Received / Not received and the check hint (phones also show the Needs you now item on Today) (1440px, English)
- `png/4-confirm-list-1440-te.png`: Owner Payments to confirm with Received / Not received and the check hint (phones also show the Needs you now item on Today) (1440px, Telugu)
- `png/5-not-received-bed-360-en.png`: Owner Not received reason sheet (reason required, examples) and a payment that arrived after the hold ended (accept again or record the refund) (360px, English)
- `png/5-not-received-bed-360-te.png`: Owner Not received reason sheet (reason required, examples) and a payment that arrived after the hold ended (accept again or record the refund) (360px, Telugu)
- `png/5-not-received-bed-390-en.png`: Owner Not received reason sheet (reason required, examples) and a payment that arrived after the hold ended (accept again or record the refund) (390px, English)
- `png/5-not-received-bed-390-te.png`: Owner Not received reason sheet (reason required, examples) and a payment that arrived after the hold ended (accept again or record the refund) (390px, Telugu)
- `png/5-not-received-bed-1440-en.png`: Owner Not received reason sheet (reason required, examples) and a payment that arrived after the hold ended (accept again or record the refund) (1440px, English)
- `png/5-not-received-bed-1440-te.png`: Owner Not received reason sheet (reason required, examples) and a payment that arrived after the hold ended (accept again or record the refund) (1440px, Telugu)
- `png/6-settings-360-en.png`: Owner Payment settings: UPI ID card (checked by NivasGo, per-property option), bed hold time 12–48 h, online account card, per-type switches (one always on), fee line, and a type paused by NivasGo with its reason (360px, English)
- `png/6-settings-360-te.png`: Owner Payment settings: UPI ID card (checked by NivasGo, per-property option), bed hold time 12–48 h, online account card, per-type switches (one always on), fee line, and a type paused by NivasGo with its reason (360px, Telugu)
- `png/6-settings-390-en.png`: Owner Payment settings: UPI ID card (checked by NivasGo, per-property option), bed hold time 12–48 h, online account card, per-type switches (one always on), fee line, and a type paused by NivasGo with its reason (390px, English)
- `png/6-settings-390-te.png`: Owner Payment settings: UPI ID card (checked by NivasGo, per-property option), bed hold time 12–48 h, online account card, per-type switches (one always on), fee line, and a type paused by NivasGo with its reason (390px, Telugu)
- `png/6-settings-1440-en.png`: Owner Payment settings: UPI ID card (checked by NivasGo, per-property option), bed hold time 12–48 h, online account card, per-type switches (one always on), fee line, and a type paused by NivasGo with its reason (1440px, English)
- `png/6-settings-1440-te.png`: Owner Payment settings: UPI ID card (checked by NivasGo, per-property option), bed hold time 12–48 h, online account card, per-type switches (one always on), fee line, and a type paused by NivasGo with its reason (1440px, Telugu)
- `png/7-add-upi-360-en.png`: Owner Add UPI ID: step 1 (UPI ID + UPI name) and the last state, Waiting for NivasGo to check (360px, English)
- `png/7-add-upi-360-te.png`: Owner Add UPI ID: step 1 (UPI ID + UPI name) and the last state, Waiting for NivasGo to check (360px, Telugu)
- `png/7-add-upi-390-en.png`: Owner Add UPI ID: step 1 (UPI ID + UPI name) and the last state, Waiting for NivasGo to check (390px, English)
- `png/7-add-upi-390-te.png`: Owner Add UPI ID: step 1 (UPI ID + UPI name) and the last state, Waiting for NivasGo to check (390px, Telugu)
- `png/7-add-upi-1440-en.png`: Owner Add UPI ID: step 1 (UPI ID + UPI name) and the last state, Waiting for NivasGo to check (1440px, English)
- `png/7-add-upi-1440-te.png`: Owner Add UPI ID: step 1 (UPI ID + UPI name) and the last state, Waiting for NivasGo to check (1440px, Telugu)
- `png/8-admin-controls-360-en.png`: Admin Online payment controls: active rules, Add rule form, What applies checker, recent changes (360px, English)
- `png/8-admin-controls-360-te.png`: Admin Online payment controls: active rules, Add rule form, What applies checker, recent changes (360px, Telugu)
- `png/8-admin-controls-390-en.png`: Admin Online payment controls: active rules, Add rule form, What applies checker, recent changes (390px, English)
- `png/8-admin-controls-390-te.png`: Admin Online payment controls: active rules, Add rule form, What applies checker, recent changes (390px, Telugu)
- `png/8-admin-controls-1440-en.png`: Admin Online payment controls: active rules, Add rule form, What applies checker, recent changes (1440px, English)
- `png/8-admin-controls-1440-te.png`: Admin Online payment controls: active rules, Add rule form, What applies checker, recent changes (1440px, Telugu)
- `png/9-admin-owner-setup-360-en.png`: Admin Owner payment setup: pick an owner; online payment account (gateway, linked account, bank, Change); booking amounts by UPI with the 3 move-ins / 60 days record and Allow now with a reason; what online payment applies per type (360px, English)
- `png/9-admin-owner-setup-360-te.png`: Admin Owner payment setup: pick an owner; online payment account (gateway, linked account, bank, Change); booking amounts by UPI with the 3 move-ins / 60 days record and Allow now with a reason; what online payment applies per type (360px, Telugu)
- `png/9-admin-owner-setup-390-en.png`: Admin Owner payment setup: pick an owner; online payment account (gateway, linked account, bank, Change); booking amounts by UPI with the 3 move-ins / 60 days record and Allow now with a reason; what online payment applies per type (390px, English)
- `png/9-admin-owner-setup-390-te.png`: Admin Owner payment setup: pick an owner; online payment account (gateway, linked account, bank, Change); booking amounts by UPI with the 3 move-ins / 60 days record and Allow now with a reason; what online payment applies per type (390px, Telugu)
- `png/9-admin-owner-setup-1440-en.png`: Admin Owner payment setup: pick an owner; online payment account (gateway, linked account, bank, Change); booking amounts by UPI with the 3 move-ins / 60 days record and Allow now with a reason; what online payment applies per type (1440px, English)
- `png/9-admin-owner-setup-1440-te.png`: Admin Owner payment setup: pick an owner; online payment account (gateway, linked account, bank, Change); booking amounts by UPI with the 3 move-ins / 60 days record and Allow now with a reason; what online payment applies per type (1440px, Telugu)
- `png/10-admin-upi-refunds-360-en.png`: Admin Overdue UPI refunds: booking-amount refunds not recorded in 7 days (Open / Cleared), recorded or not, and Clear with a reason (360px, English)
- `png/10-admin-upi-refunds-360-te.png`: Admin Overdue UPI refunds: booking-amount refunds not recorded in 7 days (Open / Cleared), recorded or not, and Clear with a reason (360px, Telugu)
- `png/10-admin-upi-refunds-390-en.png`: Admin Overdue UPI refunds: booking-amount refunds not recorded in 7 days (Open / Cleared), recorded or not, and Clear with a reason (390px, English)
- `png/10-admin-upi-refunds-390-te.png`: Admin Overdue UPI refunds: booking-amount refunds not recorded in 7 days (Open / Cleared), recorded or not, and Clear with a reason (390px, Telugu)
- `png/10-admin-upi-refunds-1440-en.png`: Admin Overdue UPI refunds: booking-amount refunds not recorded in 7 days (Open / Cleared), recorded or not, and Clear with a reason (1440px, English)
- `png/10-admin-upi-refunds-1440-te.png`: Admin Overdue UPI refunds: booking-amount refunds not recorded in 7 days (Open / Cleared), recorded or not, and Clear with a reason (1440px, Telugu)

## New strings (draft, for review)

Words already in `@nivasgo/i18n` are reused as they are and are not listed. Every string below is new; the Telugu is a draft.

| Key | English | Telugu |
| --- | ------- | ------ |
| `pay.title` | Pay {amount} | {amount} చెల్లించండి |
| `pay.for` | Booking amount for {place} · {ref} | {place} కోసం బుకింగ్ మొత్తం · {ref} |
| `pay.choose` | How do you want to pay? | ఎలా చెల్లించాలనుకుంటున్నారు? |
| `pay.upi` | Pay by UPI | UPI తో చెల్లించండి |
| `pay.upi.sub` | No fee · goes straight to {name}'s UPI ID | ఫీజు లేదు · నేరుగా {name} UPI IDకి వెళ్తుంది |
| `pay.online` | Pay online | ఆన్‌లైన్‌లో చెల్లించండి |
| `pay.online.sub` | UPI, card or net banking · Razorpay | UPI, కార్డ్ లేదా నెట్ బ్యాంకింగ్ · Razorpay |
| `pay.nofee` | You never pay a fee | మీరు ఎప్పుడూ ఫీజు చెల్లించరు |
| `pay.amount` | Amount | మొత్తం |
| `pay.what` | For | దేనికి |
| `pay.adjusted` | Adjusted against your first month's rent. | మొదటి నెల అద్దెలో సర్దుబాటు అవుతుంది. |
| `upi.payTo` | Pay to | చెల్లించాల్సినది |
| `upi.verified` | Verified | ధృవీకరించబడింది |
| `upi.note` | Add this note: {ref} | ఈ నోట్ జోడించండి: {ref} |
| `upi.noteWhy` | The note helps {name} find your payment. | ఈ నోట్ వల్ల {name} మీ చెల్లింపును సులభంగా గుర్తిస్తారు. |
| `upi.copy` | Copy | కాపీ చేయండి |
| `upi.open` | Open UPI app | UPI యాప్ తెరవండి |
| `upi.scan` | Scan with any UPI app | ఏదైనా UPI యాప్‌తో స్కాన్ చేయండి |
| `upi.copyId` | Copy UPI ID | UPI ID కాపీ చేయండి |
| `upi.after` | After paying | చెల్లించిన తర్వాత |
| `upi.paid` | I've paid | నేను చెల్లించాను |
| `upi.ref` | UPI reference (12 digits) | UPI రిఫరెన్స్ (12 అంకెలు) |
| `upi.refHelp` | Optional. It helps {name} match your payment. | ఐచ్ఛికం. {name} మీ చెల్లింపును సరిపోల్చుకోవడానికి ఉపయోగపడుతుంది. |
| `wait.title` | Waiting for {name} to confirm | {name} నిర్ధారించే వరకు వేచి ఉంది |
| `wait.said` | You said you paid {amount} {when} | మీరు {amount} {when} చెల్లించినట్లు చెప్పారు |
| `wait.next` | What happens next | తర్వాత ఏమవుతుంది |
| `wait.n1` | Your bed is held once {name} confirms. | {name} నిర్ధారించగానే మీ బెడ్ మీకోసం ఉంచబడుతుంది. |
| `wait.n2` | You get a message here and on WhatsApp. | మీకు ఇక్కడ, వాట్సాప్‌లో సందేశం వస్తుంది. |
| `wait.ref` | UPI reference {ref} | UPI రిఫరెన్స్ {ref} |
| `nr.title` | {name} says the payment didn't reach them | చెల్లింపు తమకు అందలేదని {name} చెబుతున్నారు |
| `nr.reason` | Amount is not in my account yet. | నా ఖాతాలో మొత్తం ఇంకా కనిపించలేదు. |
| `nr.pay` | Pay again | మళ్లీ చెల్లించండి |
| `nr.state` | Payment not received | చెల్లింపు రాలేదు |
| `state.a` | Waiting | వేచి ఉంది |
| `state.b` | Not received | రాలేదు |
| `when.today` | today 6:12 PM | ఈరోజు సాయంత్రం 6:12 |
| `pc.title` | Payments to confirm | నిర్ధారించాల్సిన చెల్లింపులు |
| `pc.rent` | Rent | అద్దె |
| `pc.says` | says paid {when} | {when} చెల్లించినట్లు చెప్పారు |
| `pc.ref` | UPI ref {ref} | UPI రిఫ్ {ref} |
| `pc.noRef` | No UPI reference given | UPI రిఫరెన్స్ ఇవ్వలేదు |
| `pc.notReceived` | Not received | రాలేదు |
| `pc.hint` | Check your UPI app for {amount} with the note {ref} | మీ UPI యాప్‌లో {ref} నోట్‌తో {amount} వచ్చిందో చూడండి |
| `pc.nyn` | {name} says {what} {amount} is paid. Check and confirm. | {name} {what} {amount} చెల్లించినట్లు చెప్పారు. చూసి నిర్ధారించండి. |
| `pc.review` | Review | చూడండి |
| `pc.sub` | These payments went straight to your UPI ID. Confirm each one after you see it in your UPI app. | ఈ చెల్లింపులు నేరుగా మీ UPI IDకి వచ్చాయి. మీ UPI యాప్‌లో చూశాక ఒక్కొక్కటి నిర్ధారించండి. |
| `nr5.title` | Payment not received | చెల్లింపు రాలేదు |
| `nr5.ask` | Why? {name} will see this. | ఎందుకు? ఇది {name}కు కనిపిస్తుంది. |
| `nr5.e1` | Amount is not in my account yet | నా ఖాతాలో మొత్తం ఇంకా కనిపించలేదు |
| `nr5.e2` | Amount is less than {amount} | మొత్తం {amount} కంటే తక్కువ ఉంది |
| `nr5.e3` | Note {ref} is missing | {ref} నోట్ లేదు |
| `nr5.req` | A reason is required (at least 5 characters). | కారణం తప్పనిసరి (కనీసం 5 అక్షరాలు). |
| `nr5.send` | Send to {name} | {name}కు పంపండి |
| `bed.title` | Bed 102 C was taken | బెడ్ 102 C వేరే వారికి కేటాయించారు |
| `bed.text` | Choose another bed for {name}, then confirm the payment. | {name} కోసం మరో బెడ్ ఎంచుకొని, చెల్లింపును నిర్ధారించండి. |
| `bed.avail` | Available | అందుబాటులో ఉంది |
| `bed.occ` | Occupied | నిండి ఉంది |
| `bed.confirm` | Confirm with Bed 103 B | బెడ్ 103 Bతో నిర్ధారించండి |
| `bed.refund` | Or record a refund | లేదా రీఫండ్ నమోదు చేయండి |
| `ps.title` | Payment settings | చెల్లింపు సెట్టింగ్‌లు |
| `ps.upiCard` | Your UPI ID | మీ UPI ID |
| `ps.verifiedOn` | Verified {date} | {date} ధృవీకరించారు |
| `ps.change` | Change | మార్చండి |
| `ps.onlineCard` | Online payment account | ఆన్‌లైన్ చెల్లింపుల ఖాతా |
| `ps.linked` | Linked | లింక్ అయింది |
| `ps.bank` | Bank {mask} | బ్యాంక్ {mask} |
| `ps.types` | How people can pay you | మీకు ఎలా చెల్లించవచ్చు |
| `ps.type` | Payment type | చెల్లింపు రకం |
| `ps.byUpi` | Pay by UPI | UPI తో చెల్లింపు |
| `ps.online` | Online payment | ఆన్‌లైన్ చెల్లింపు |
| `ps.on` | On | ఆన్ |
| `ps.off` | Off | ఆఫ్ |
| `ps.fee` | About {fee} on {amount} ({pct}), paid by you: taken from what reaches your bank. The person paying never pays a fee. | {amount}కు సుమారు {fee} ({pct}), మీరే చెల్లిస్తారు: మీ బ్యాంకుకు చేరే మొత్తం నుండి తీసుకుంటారు. చెల్లించేవారు ఎప్పుడూ ఫీజు చెల్లించరు. |
| `ps.paused` | Online payment is paused in {city} by NivasGo: {reason} | {city}లో ఆన్‌లైన్ చెల్లింపును NivasGo నిలిపివేసింది: {reason} |
| `ps.pausedReason` | Gateway KYC pending for local banks | లోకల్ బ్యాంకులకు గేట్‌వే KYC పెండింగ్‌లో ఉంది |
| `ps.paused.short` | Paused by NivasGo | NivasGo నిలిపివేసింది |
| `ps.upiOnly` | People can still pay you by UPI. | ఇప్పటికీ UPI తో మీకు చెల్లించవచ్చు. |
| `ps.date` | Wed, 2 Dec | బుధ, 2 డిసెం |
| `add.title` | Add UPI ID | UPI ID జోడించండి |
| `add.step` | Step {n} of 3 | {n}వ దశ / 3 |
| `add.s1` | UPI ID | UPI ID |
| `add.s2` | Check name | పేరు చూడండి |
| `add.s3` | Code | కోడ్ |
| `add.q` | Is this your account? | ఇది మీ ఖాతానేనా? |
| `add.help` | This is the name your bank has for {id}. People paying you see it before they pay. | {id} కోసం మీ బ్యాంకులో ఉన్న పేరు ఇది. మీకు చెల్లించేవారు చెల్లించే ముందు దీన్ని చూస్తారు. |
| `add.no` | No, change UPI ID | కాదు, UPI ID మార్చండి |
| `add.next` | Next, we send a 6-digit code to your mobile to confirm it's you. | తర్వాత, మీరేనని నిర్ధారించడానికి మీ మొబైల్‌కు 6 అంకెల కోడ్ పంపుతాం. |
| `add.code` | Enter the 6-digit code sent to your mobile | మీ మొబైల్‌కు వచ్చిన 6 అంకెల కోడ్ నమోదు చేయండి |
| `ad.admin` | Admin | అడ్మిన్ |
| `ad.menu` | Menu | మెనూ |
| `ad.finance` | Finance | ఫైనాన్స్ |
| `ad.title` | Online payment controls | ఆన్‌లైన్ చెల్లింపు నియంత్రణలు |
| `ad.intro` | Most specific rule wins. Owners see the reason when online payment is paused. | అత్యంత నిర్దిష్టమైన నియమమే వర్తిస్తుంది. ఆన్‌లైన్ చెల్లింపు నిలిపివేసినప్పుడు యజమానులకు కారణం కనిపిస్తుంది. |
| `ad.active` | Active rules | అమలులో ఉన్న నియమాలు |
| `ad.where` | Where | ఎక్కడ |
| `ad.type` | Payment type | చెల్లింపు రకం |
| `ad.online` | Online | ఆన్‌లైన్ |
| `ad.since` | Since | ఎప్పటి నుండి |
| `ad.end` | End | ముగించండి |
| `ad.everywhere` | Everywhere | అన్ని చోట్లా |
| `ad.all` | All | అన్నీ |
| `ad.allowed` | Allowed | అనుమతి ఉంది |
| `ad.stopped` | Stopped | ఆపివేశారు |
| `ad.city` | City | నగరం |
| `ad.operator` | Operator | ఆపరేటర్ |
| `ad.r1` | Gateway KYC pending for local banks | లోకల్ బ్యాంకులకు గేట్‌వే KYC పెండింగ్‌లో ఉంది |
| `ad.r2` | Owner asked | యజమాని కోరారు |
| `ad.r0` | Default | డిఫాల్ట్ |
| `ad.add` | Add a rule | నియమాన్ని జోడించండి |
| `ad.action` | Online payment | ఆన్‌లైన్ చెల్లింపు |
| `ad.allow` | Allow | అనుమతించు |
| `ad.stop` | Stop | ఆపు |
| `ad.reasonReq` | Reason (required, shown to owners) | కారణం (తప్పనిసరి, యజమానులకు కనిపిస్తుంది) |
| `ad.save` | Add rule | నియమం జోడించండి |
| `ad.check` | What applies | ఏది వర్తిస్తుంది |
| `ad.checkQ` | Check an operator and a payment type | ఒక ఆపరేటర్, చెల్లింపు రకాన్ని చూడండి |
| `ad.checkRes` | Online payment is stopped for {op}, Rent. Rule: Operator {op}, Rent. Reason: Owner asked. | {op}, అద్దెకు ఆన్‌లైన్ చెల్లింపు ఆపివేశారు. నియమం: ఆపరేటర్ {op}, అద్దె. కారణం: యజమాని కోరారు. |
| `ad.recent` | Recent changes | ఇటీవలి మార్పులు |
| `ad.h1` | {who} stopped online payment for Operator Sai Residency, Rent | {who} Sai Residency, అద్దెకు ఆన్‌లైన్ చెల్లింపును ఆపారు |
| `ad.h2` | {who} ended a rule for Hyderabad, Booking amount | {who} హైదరాబాద్, బుకింగ్ మొత్తం నియమాన్ని ముగించారు |
| `ad.date1` | Tue, 8 Dec | మంగళ, 8 డిసెం |
| `ad.date2` | Mon, 30 Nov | సోమ, 30 నవం |
| `ad.date3` | Fri, 20 Nov | శుక్ర, 20 నవం |
| `ad.reasonReq2` | Reason (required, kept in the audit log) | కారణం (తప్పనిసరి, ఆడిట్ లాగ్‌లో ఉంటుంది) |
| `ow.title` | Owner payment setup | యజమాని చెల్లింపు ఏర్పాటు |
| `ow.intro` | Pick an owner's business to see how their tenants can pay and change it. | ఒక యజమాని వ్యాపారాన్ని ఎంచుకోండి: వారి అద్దెదారులు ఎలా చెల్లించవచ్చో చూసి మార్చండి. |
| `ow.acct` | Online payment account | ఆన్‌లైన్ చెల్లింపు ఖాతా |
| `ow.active` | Active | యాక్టివ్ |
| `ow.provider` | Gateway | గేట్‌వే |
| `ow.linked` | Linked account | లింక్ చేసిన ఖాతా |
| `ow.bank` | Bank account | బ్యాంక్ ఖాతా |
| `ow.updated` | Last changed {date} | చివరిగా మార్చింది {date} |
| `ow.acctHelp` | Online payments settle to this account. Suspended: online payment stops for this owner until it is active again. | ఆన్‌లైన్ చెల్లింపులు ఈ ఖాతాకు జమ అవుతాయి. నిలిపివేస్తే, మళ్లీ యాక్టివ్ అయ్యే వరకు ఈ యజమానికి ఆన్‌లైన్ చెల్లింపు ఆగుతుంది. |
| `ow.change` | Change | మార్చండి |
| `ow.pendTitle` | Change waiting for confirmation | మార్పు నిర్ధారణ కోసం వేచి ఉంది |
| `ow.pendNew` | New: Razorpay {acc}, bank {bank} | కొత్తది: Razorpay {acc}, బ్యాంక్ {bank} |
| `ow.pendWho` | Asked by {who}, {date}. The owner was told at once. | {date}న {who} కోరారు. యజమానికి వెంటనే తెలియజేశాం. |
| `ow.pendHow` | It takes effect when the owner confirms with a code to their mobile, or a second admin approves. Until then the current account stays active. | యజమాని తమ మొబైల్‌కు వచ్చిన కోడ్‌తో నిర్ధారించినప్పుడు లేదా రెండో అడ్మిన్ ఆమోదించినప్పుడు ఇది అమలవుతుంది. అప్పటివరకు ప్రస్తుత ఖాతానే యాక్టివ్‌గా ఉంటుంది. |
| `ow.pendDate` | Mon, 14 Dec | సోమ, 14 డిసెం |
| `ow.approve` | Approve change | మార్పును ఆమోదించండి |
| `ow.cancelChange` | Cancel change | మార్పు రద్దు చేయండి |
| `ow.approveHelp` | Only an admin other than {who} can approve. Approving, cancelling and the owner's confirmation are audit-logged. | {who} కాకుండా వేరే అడ్మిన్ మాత్రమే ఆమోదించగలరు. ఆమోదం, రద్దు, యజమాని నిర్ధారణ ఆడిట్ లాగ్‌లో నమోదవుతాయి. |
| `ow.upiTitle` | Booking amounts by UPI | UPI తో బుకింగ్ మొత్తాలు |
| `ow.notYet` | Not yet | ఇంకా లేదు |
| `ow.upiRule` | New owners take booking amounts online only, until they have 3 move-ins and 60 days since NivasGo checked their UPI ID. | కొత్త యజమానులు 3 చేరికలు, NivasGo వారి UPI ID తనిఖీ చేసి 60 రోజులు అయ్యే వరకు బుకింగ్ మొత్తాలను ఆన్‌లైన్‌లోనే తీసుకుంటారు. |
| `ow.moveIns` | Move-ins | చేరికలు |
| `ow.days` | Days since UPI ID checked | UPI ID తనిఖీ చేసి గడిచిన రోజులు |
| `ow.of` | {n} of {m} | {m}లో {n} |
| `ow.reasonEx` | Known owner, 4 years on another platform, KYC done | తెలిసిన యజమాని, వేరే ప్లాట్‌ఫామ్‌లో 4 సంవత్సరాలు, KYC పూర్తయింది |
| `ow.allow` | Allow booking amounts by UPI now | ఇప్పుడే UPI తో బుకింగ్ మొత్తాలను అనుమతించండి |
| `ow.allowHelp` | You can undo this later: the owner goes back to the 3 move-ins / 60 days rule. An open overdue UPI refund still stops it. | తర్వాత రద్దు చేయవచ్చు: యజమాని మళ్లీ 3 చేరికలు / 60 రోజుల నియమానికి వెళ్తారు. గడువు దాటిన UPI వాపసు తెరిచి ఉంటే ఇది ఆగుతుంది. |
| `ow.applies` | Online payment for this owner | ఈ యజమానికి ఆన్‌లైన్ చెల్లింపు |
| `ow.appliesHelp` | From the online payment rules (most specific wins). Change them under Online payment controls. | ఆన్‌లైన్ చెల్లింపు నియమాల నుండి (అత్యంత నిర్దిష్టమైనదే వర్తిస్తుంది). ఆన్‌లైన్ చెల్లింపు నియంత్రణలలో మార్చండి. |
| `es.title` | Overdue UPI refunds | గడువు దాటిన UPI వాపసులు |
| `es.intro` | A booking amount paid by UPI that the owner had to send back and didn't record in 7 days. While one is open, that owner's booking amounts go online only. | యజమాని తిరిగి పంపాల్సిన, 7 రోజుల్లో నమోదు చేయని UPI బుకింగ్ మొత్తం. ఇది తెరిచి ఉన్నంతవరకు ఆ యజమాని బుకింగ్ మొత్తాలు ఆన్‌లైన్‌లోనే. |
| `es.open` | Open | తెరిచి ఉన్నవి |
| `es.cleared` | Cleared | క్లియర్ చేసినవి |
| `es.payment` | Payment | చెల్లింపు |
| `es.amount` | Amount | మొత్తం |
| `es.payer` | Paid by | చెల్లించినవారు |
| `es.dueSince` | Refund due since | వాపసు గడువు |
| `es.status` | Refund | వాపసు |
| `es.due1` | Fri, 4 Dec (9 days) | శుక్ర, 4 డిసెం (9 రోజులు) |
| `es.due2` | Sat, 5 Dec (8 days) | శని, 5 డిసెం (8 రోజులు) |
| `es.notRefunded` | Not recorded | నమోదు కాలేదు |
| `es.refunded` | Recorded {rf} | నమోదైంది {rf} |
| `es.clear` | Clear | క్లియర్ చేయండి |
| `es.clearTitle` | Clear {py} | {py} క్లియర్ చేయండి |
| `es.clearText` | Clear it after you have checked with the owner and the tenant that the money went back. The owner never recorded this refund, so clearing records it (RF-, recorded by NivasGo support) and tells the tenant. | డబ్బు తిరిగి వెళ్లిందని యజమాని, అద్దెదారుతో తనిఖీ చేశాకే క్లియర్ చేయండి. యజమాని ఈ వాపసును నమోదు చేయలేదు, కాబట్టి క్లియర్ చేస్తే అది నమోదవుతుంది (RF-, NivasGo సపోర్ట్ నమోదు చేసింది), అద్దెదారుకు తెలియజేస్తాం. |
| `es.reasonEx` | Tenant confirmed on call: ₹2,000 back on 11 Dec | అద్దెదారు ఫోన్‌లో నిర్ధారించారు: 11 డిసెం న ₹2,000 తిరిగి వచ్చింది |
| `nav.daily` | Daily | రోజువారీ |
| `nav.property` | Property | ప్రాపర్టీ |
| `nav.team` | Team & account | బృందం & ఖాతా |
| `nav.settings` | Payment settings | చెల్లింపు సెట్టింగ్‌లు |
| `nav.confirm` | Payments to confirm | నిర్ధారించాల్సిన చెల్లింపులు |
| `nav.docs` | Documents | పత్రాలు |
| `nav.photos` | Photos | ఫోటోలు |
| `nav.payouts` | Payouts | పేఅవుట్లు |
| `tn.search` | Search | వెతకండి |
| `tn.bookings` | Bookings & visits | బుకింగ్‌లు & సందర్శనలు |
| `upi.shouldShow` | This should show as {name} in your UPI app. A different name? Don't pay: use Report a problem. | మీ UPI యాప్‌లో ఇది {name} అని కనిపించాలి. వేరే పేరు కనిపిస్తే చెల్లించకండి, సమస్యను తెలియజేయండి. |
| `upi.showQr` | Show QR | QR చూపించండి |
| `upi.qrWhy` | To pay from another phone | మరో ఫోన్ నుండి చెల్లించడానికి |
| `ps.checkedOn` | Checked by NivasGo, {date} | {date}న NivasGo తనిఖీ చేసింది |
| `ps.forAll` | Used for all your properties. | మీ అన్ని ప్రాపర్టీలకు ఇదే వాడతారు. |
| `ps.addOverride` | Use a different UPI ID for one property | ఒక ప్రాపర్టీకి వేరే UPI ID వాడండి |
| `ps.holdTitle` | How long a bed stays held after you accept | అంగీకరించిన తర్వాత బెడ్ ఎంతసేపు హోల్డ్‌లో ఉంటుంది |
| `ps.holdHelp` | If the booking amount isn't paid in time, the bed becomes available again. | సమయంలోగా బుకింగ్ మొత్తం చెల్లించకపోతే, బెడ్ మళ్లీ అందుబాటులోకి వస్తుంది. |
| `ps.hours` | {n} hours | {n} గంటలు |
| `ps.lastOn` | At least one way to pay stays on. | కనీసం ఒక చెల్లింపు విధానం ఆన్‌లో ఉండాలి. |
| `late.title` | Paid after the hold ended | హోల్డ్ ముగిసిన తర్వాత చెల్లించారు |
| `late.text` | {name} says they paid ₹2,000 by UPI after the 24-hour hold on bed 103 B ended. The bed is still available. | బెడ్ 103 B పై 24 గంటల హోల్డ్ ముగిసిన తర్వాత ₹2,000 UPI తో చెల్లించానని {name} చెబుతున్నారు. బెడ్ ఇంకా అందుబాటులో ఉంది. |
| `late.accept` | Received · accept and hold 103 B | అందింది · అంగీకరించి 103 B హోల్డ్ చేయండి |
| `late.refund` | I sent it back | నేను తిరిగి పంపాను |
| `late.refundHelp` | Send the money back from your UPI app first, then record it here. | ముందుగా మీ UPI యాప్ నుండి డబ్బు తిరిగి పంపండి, తర్వాత ఇక్కడ నమోదు చేయండి. |
| `add2.s1` | UPI ID | UPI ID |
| `add2.s2` | Code | కోడ్ |
| `add2.s3` | NivasGo check | NivasGo తనిఖీ |
| `add2.id` | UPI ID | UPI ID |
| `add2.name` | UPI name | UPI పేరు |
| `add2.nameHelp` | The name your UPI app shows when someone pays you. People paying you see it before they pay. | మీకు ఎవరైనా చెల్లించినప్పుడు UPI యాప్‌లో కనిపించే పేరు. చెల్లించేవారు చెల్లించే ముందు దీన్ని చూస్తారు. |
| `add2.continue` | Continue | కొనసాగించండి |
| `add2.waitTitle` | Waiting for NivasGo to check | NivasGo తనిఖీ కోసం వేచి ఉంది |
| `add2.waitText` | We check that {name} matches your KYC documents, usually within a working day. Until then, people can't pay you by UPI in the app. | {name} మీ KYC పత్రాలతో సరిపోతుందో మేము తనిఖీ చేస్తాం, సాధారణంగా ఒక పని దినంలో. అప్పటివరకు యాప్‌లో మీకు UPI తో చెల్లించలేరు. |
