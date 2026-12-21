# AutoPay for rent: design proposal (not built)

See PLAN.md. Static mockups made by build.mjs from strings.mjs, parts.mjs and screens.mjs (design tooling only).

## Images

- `png/1-tenant-setup-390-en.png`: Tenant Rent: set up AutoPay (most it can charge = rent + room for metered electricity, charged on the due date, the rules, Set up AutoPay in UPI app) (390px, English)
- `png/1-tenant-setup-390-te.png`: Tenant Rent: set up AutoPay (most it can charge = rent + room for metered electricity, charged on the due date, the rules, Set up AutoPay in UPI app) (390px, Telugu)
- `png/1-tenant-setup-1440-en.png`: Tenant Rent: set up AutoPay (most it can charge = rent + room for metered electricity, charged on the due date, the rules, Set up AutoPay in UPI app) (1440px, English)
- `png/1-tenant-setup-1440-te.png`: Tenant Rent: set up AutoPay (most it can charge = rent + room for metered electricity, charged on the due date, the rules, Set up AutoPay in UPI app) (1440px, Telugu)
- `png/2-tenant-on-390-en.png`: Tenant Rent with AutoPay on: the day-before notice with the bill, next charge, history, Change / Turn off, and the Turn off AutoPay? sheet (390px, English)
- `png/2-tenant-on-390-te.png`: Tenant Rent with AutoPay on: the day-before notice with the bill, next charge, history, Change / Turn off, and the Turn off AutoPay? sheet (390px, Telugu)
- `png/3-tenant-failed-390-en.png`: Tenant: a charge that didn't go through becomes Pending rent with the reason and Pay now; the reminder text (390px, English)
- `png/3-tenant-failed-390-te.png`: Tenant: a charge that didn't go through becomes Pending rent with the reason and Pay now; the reminder text (390px, Telugu)
- `png/4-owner-residents-390-en.png`: Owner Residents: AutoPay summary, filter chips, each resident's AutoPay status (on, failed → Pending rent, off by the resident, cash) (390px, English)
- `png/4-owner-residents-390-te.png`: Owner Residents: AutoPay summary, filter chips, each resident's AutoPay status (on, failed → Pending rent, off by the resident, cash) (390px, Telugu)
- `png/4-owner-residents-1440-en.png`: Owner Residents: AutoPay summary, filter chips, each resident's AutoPay status (on, failed → Pending rent, off by the resident, cash) (1440px, English)
- `png/4-owner-residents-1440-te.png`: Owner Residents: AutoPay summary, filter chips, each resident's AutoPay status (on, failed → Pending rent, off by the resident, cash) (1440px, Telugu)
- `png/5-owner-resident-390-en.png`: Owner resident page: AutoPay panel (read-only; only the resident changes it) and the monthly meter reading AutoPay needs (390px, English)
- `png/5-owner-resident-390-te.png`: Owner resident page: AutoPay panel (read-only; only the resident changes it) and the monthly meter reading AutoPay needs (390px, Telugu)

## New strings (draft, for review)

Words already in `@nivasgo/i18n` are reused as they are and are not listed. Every string below is new; the Telugu is a draft.

| Key | English | Telugu |
| --- | ------- | ------ |
| `ap.name` | AutoPay | ఆటోపే |
| `ap.rentTitle` | Rent | అద్దె |
| `ap.nextRent` | Next rent | తదుపరి అద్దె |
| `ap.nextRentVal` | {rent} + electricity · due {date} | {rent} + కరెంటు · గడువు {date} |
| `ap.noPending` | No Pending rent | బాకీ అద్దె లేదు |
| `ap.setupTitle` | Pay rent automatically | అద్దె ఆటోమేటిక్‌గా చెల్లించండి |
| `ap.setupLead` | Set up AutoPay once in your UPI app. Each month we charge that month's rent and electricity on the due date, straight to {owner}'s account. | మీ UPI యాప్‌లో ఒక్కసారి ఆటోపే సెట్ చేయండి. ప్రతి నెలా గడువు రోజున ఆ నెల అద్దె, కరెంటు బిల్లు నేరుగా {owner} ఖాతాకు వెళ్తాయి. |
| `ap.max` | Most it can charge in a month | ఒక నెలలో గరిష్ఠంగా తీసే మొత్తం |
| `ap.maxHelp` | Rent {rent} + room for electricity (your highest bill in the last 3 months was {high}). You pay only the actual bill. | అద్దె {rent} + కరెంటుకు చోటు (గత 3 నెలల్లో మీ అత్యధిక బిల్లు {high}). అసలు బిల్లు మాత్రమే తీస్తాం. |
| `ap.when` | Charged on | తీసే రోజు |
| `ap.whenVal` | The 1st of each month (your rent due date) | ప్రతి నెలా 1వ తేదీ (మీ అద్దె గడువు) |
| `ap.rules` | Good to know | తెలుసుకోవాల్సినవి |
| `ap.rule1` | Your bank tells you the amount at least a day before. | కనీసం ఒక రోజు ముందే మీ బ్యాంక్ మొత్తాన్ని చెబుతుంది. |
| `ap.rule2` | Over ₹15,000 in a month, your UPI app asks you to approve it with your PIN. | ఒక నెలలో ₹15,000 దాటితే, మీ UPI యాప్ PIN తో ఆమోదించమని అడుగుతుంది. |
| `ap.rule3` | Turn it off any time, here or in your UPI app. | ఎప్పుడైనా ఆపేయవచ్చు, ఇక్కడ లేదా మీ UPI యాప్‌లో. |
| `ap.rule4` | If a charge doesn't go through, it shows as Pending rent and you can pay it yourself. | చెల్లింపు జరగకపోతే, అది బాకీ అద్దెగా కనిపిస్తుంది, మీరే చెల్లించవచ్చు. |
| `ap.setupBtn` | Set up AutoPay in UPI app | UPI యాప్‌లో ఆటోపే సెట్ చేయండి |
| `ap.via` | Through Razorpay. You never pay a fee. | Razorpay ద్వారా. మీకు ఎలాంటి ఫీజు లేదు. |
| `ap.on` | AutoPay on | ఆటోపే ఆన్ |
| `ap.off` | AutoPay off | ఆటోపే ఆఫ్ |
| `ap.notOn` | Not on AutoPay | ఆటోపే లేదు |
| `ap.failed` | AutoPay didn't go through | ఆటోపే జరగలేదు |
| `ap.failedShort` | AutoPay failed | ఆటోపే విఫలం |
| `ap.nextCharge` | Next charge | తదుపరి చెల్లింపు |
| `ap.nextChargeVal` | {date} · rent {rent} + electricity | {date} · అద్దె {rent} + కరెంటు |
| `ap.meterNote` | {owner} adds the meter reading by {date}; you'll see the full amount then. | {owner} {date} లోపు మీటర్ రీడింగ్ వేస్తారు; అప్పుడు పూర్తి మొత్తం కనిపిస్తుంది. |
| `ap.upTo` | Up to {max} a month | నెలకు గరిష్ఠంగా {max} |
| `ap.history` | Charged by AutoPay | ఆటోపే ద్వారా చెల్లించినవి |
| `ap.paid` | Paid | చెల్లించారు |
| `ap.changeMax` | Change the most it can charge | గరిష్ఠ మొత్తం మార్చండి |
| `ap.turnOff` | Turn off AutoPay | ఆటోపే ఆపేయండి |
| `ap.offTitle` | Turn off AutoPay? | ఆటోపే ఆపేయాలా? |
| `ap.offText` | Nothing more is charged automatically. From {month} you pay rent yourself (Pay by UPI or Pay online). You can set it up again any time. | ఇకపై ఏదీ ఆటోమేటిక్‌గా తీయం. {month} నుంచి అద్దె మీరే చెల్లించాలి (UPI తో లేదా ఆన్‌లైన్‌లో). ఎప్పుడైనా మళ్లీ సెట్ చేయవచ్చు. |
| `ap.offBtn` | Turn off | ఆపేయండి |
| `ap.keep` | Keep AutoPay | ఆటోపే ఉంచండి |
| `ap.soonTitle` | {amount} will be charged tomorrow | రేపు {amount} తీస్తాం |
| `ap.soonBreak` | Rent {rent} + electricity {elec} ({units} units × {unit}) | అద్దె {rent} + కరెంటు {elec} ({units} యూనిట్లు × {unit}) |
| `ap.failReason` | Reason: {reason} | కారణం: {reason} |
| `ap.reasonBalance` | your bank account didn't have enough balance | మీ బ్యాంక్ ఖాతాలో సరిపడా బ్యాలెన్స్ లేదు |
| `ap.failNext` | AutoPay stays on and charges next month as usual. Nothing more is taken for {month} automatically. | ఆటోపే ఆన్‌లోనే ఉంటుంది, వచ్చే నెల మామూలుగా తీస్తుంది. {month} కోసం ఇకపై ఏదీ ఆటోమేటిక్‌గా తీయం. |
| `ap.payNow` | Pay {amount} now | ఇప్పుడు {amount} చెల్లించండి |
| `ap.reminder` | The reminder we send (WhatsApp, SMS) | మేము పంపే గుర్తుచేత (WhatsApp, SMS) |
| `ap.reminderText` | NivasGo: AutoPay for your {month} rent at {place} didn't go through ({reason}). Pending rent {amount}. Pay here: nivasgo.com/pay | NivasGo: {place} లో మీ {month} అద్దె ఆటోపే జరగలేదు ({reason}). బాకీ అద్దె {amount}. ఇక్కడ చెల్లించండి: nivasgo.com/pay |
| `ap.reasonShort` | low balance | బ్యాలెన్స్ తక్కువ |
| `oa.summary` | AutoPay: {on} of {all} residents | ఆటోపే: {all} మందిలో {on} మంది |
| `oa.summaryNext` | Next run {date}: about {amount} (rent; electricity added from your meter readings) | తదుపరి {date}: సుమారు {amount} (అద్దె; మీటర్ రీడింగ్‌ల నుంచి కరెంటు కలుపుతాం) |
| `oa.all` | All | అందరూ |
| `oa.failedChip` | AutoPay failed ({n}) | ఆటోపే విఫలం ({n}) |
| `oa.onChip` | AutoPay on ({n}) | ఆటోపే ఆన్ ({n}) |
| `oa.notChip` | Not on AutoPay ({n}) | ఆటోపే లేనివారు ({n}) |
| `oa.room` | Room | గది |
| `oa.status` | AutoPay | ఆటోపే |
| `oa.thisMonth` | December | డిసెంబర్ |
| `oa.offBy` | Turned off by {name} on {date} | {date} న {name} ఆపేశారు |
| `oa.cash` | Pays cash; you record it | నగదు చెల్లిస్తారు; మీరు నమోదు చేస్తారు |
| `oa.failedRow` | {month}: {reason}. Now Pending rent {amount}; reminder sent. | {month}: {reason}. ఇప్పుడు బాకీ అద్దె {amount}; గుర్తుచేత పంపాం. |
| `oa.onlyResident` | Only the resident can set up, change or turn off AutoPay. It stops by itself at move-out. | ఆటోపే సెట్ చేయడం, మార్చడం, ఆపడం నివాసి మాత్రమే చేయగలరు. వెళ్లిపోయేటప్పుడు దానంతట అదే ఆగిపోతుంది. |
| `oa.meterTitle` | Meter reading for {month} | {month} మీటర్ రీడింగ్ |
| `oa.meterHelp` | Add it by {date} so AutoPay charges electricity with rent. Late, and electricity stays as Pending rent. | {date} లోపు వేస్తే ఆటోపే అద్దెతో పాటు కరెంటు కూడా తీస్తుంది. ఆలస్యమైతే కరెంటు బాకీ అద్దెగా ఉంటుంది. |
| `oa.reading` | Reading now | ఇప్పటి రీడింగ్ |
| `oa.lastReading` | Last: {n} on {date} | గతసారి: {date} న {n} |
| `oa.elecCalc` | {units} units × {unit} = {amount} | {units} యూనిట్లు × {unit} = {amount} |
| `oa.history` | AutoPay this year | ఈ సంవత్సరం ఆటోపే |
