# Wording sweep, 1 January 2027

App strings changed: English 15, Telugu 109, Hindi 198. Notification template changes: 30.
Legal, footer, contact, grievance, delete-account and about strings are handled separately and were not touched.

## App strings (packages/i18n)

| Key | Language | Before | After | Why |
| --- | --- | --- | --- | --- |
| `admin.signIn` | en | Sign in | Log in | one wording for log in (not "sign in") |
| `help.contact.body` | en | Questions about a place, a booking or your account: write to our grievance officer. Their email, phone and hours are on the Grievance officer page. | Questions about a place, a booking or your account: write to our grievance officer. Their email and response times are on the Grievance officer page. | grievance page shows email and response times, no phone |
| `help.a.change-language.summary` | en | Use the Language switch in the site header, or in the menu on a phone. NivasGo works in English and Telugu. | Use the Language switch in the site header, or in the menu on a phone. NivasGo works in English, Telugu and Hindi. | Hindi is also offered |
| `location.approx` | en | Approximate location. Exact address is shared after your visit or booking is confirmed. | Approximate location. The exact address is shared after your visit or booking is confirmed. | missing article |
| `listing.noBedsNow` | en | No beds Available now | No beds available now | stray capital |
| `kf.notice` | en | {days} days notice | {days} days' notice | grammar |
| `kf.notice.one` | en | 1 day notice | 1 day's notice | grammar |
| `admin.usr.counts` | en | {bookings} bookings · {reviews} reviews · {sessions} signed-in devices | {bookings} bookings · {reviews} reviews · {sessions} logged-in devices | one wording for log in (not "sign in") |
| `error.test_send_unavailable` | en | A test cannot be sent on this channel yet (add an email or sign in to the app). | A test cannot be sent on this channel yet (add an email or log in to the app). | one wording for log in (not "sign in") |
| `error.authority_email_not_government` | en | The officer needs a verified email on a government domain (gov.in or nic.in). They sign in and add it in their account first. | The officer needs a verified email on a government domain (gov.in or nic.in). They log in and add it in their account first. | one wording for log in (not "sign in") |
| `authp.officerHelp` | en | The officer first signs in to NivasGo with this mobile and verifies an official email (gov.in or nic.in). Every other admin is emailed when you add an officer. | The officer first logs in to NivasGo with this mobile and verifies an official email (gov.in or nic.in). Every other admin is emailed when you add an officer. | one wording for log in (not "sign in") |
| `admin.pr.firstDaysLine.one` | en | First 1 day after joining | First day after joining | "First 1 day" read wrongly |
| `admin.pr.firstMonthsLine.one` | en | First 1 month after joining | First month after joining | "First 1 month" read wrongly |
| `uo.refund.why.booking_cancelled` | en | The booking was cancelled, so the booking amount is sent back to your UPI app | The booking was cancelled, so the booking amount is sent back to you by UPI | the owner sends the money back by UPI; "sent back to your UPI app" read oddly |
| `uo.refund.why.no_bed_held` | en | No bed was held for this payment, so it is sent back to your UPI app | No bed was held for this payment, so it is sent back to you by UPI | the owner sends the money back by UPI; "sent back to your UPI app" read oddly |
| `login.codeSent` | te | {phone} కి కోడ్ పంపాము. ఇది 10 నిమిషాల్లో గడువు ముగుస్తుంది. | {phone} కి కోడ్ పంపాము. దీని గడువు 10 నిమిషాల్లో ముగుస్తుంది. | ungrammatical expiry sentence |
| `error.rate_limited` | te | చాలా ప్రయత్నాలు. {seconds} సెకన్ల తర్వాత మళ్ళీ ప్రయత్నించండి. | చాలా ప్రయత్నాలు. {seconds} సెకన్ల తర్వాత మళ్లీ ప్రయత్నించండి. | consistent spelling of మళ్లీ |
| `error.service_busy` | te | ప్రస్తుతం రద్దీగా ఉంది. కొన్ని సెకన్ల తర్వాత మళ్ళీ ప్రయత్నించండి. | ప్రస్తుతం రద్దీగా ఉంది. కొన్ని సెకన్ల తర్వాత మళ్లీ ప్రయత్నించండి. | consistent spelling of మళ్లీ |
| `error.generic` | te | ఏదో పొరపాటు జరిగింది. మళ్ళీ ప్రయత్నించండి. | ఏదో పొరపాటు జరిగింది. మళ్లీ ప్రయత్నించండి. | consistent spelling of మళ్లీ |
| `admin.signIn` | te | సైన్ ఇన్ | లాగిన్ | one wording for log in (not "sign in") |
| `help.contact.body` | te | వసతి, బుకింగ్ లేదా మీ ఖాతా గురించి ప్రశ్నలు ఉంటే మా ఫిర్యాదుల అధికారికి రాయండి. వారి ఇమెయిల్, ఫోన్, సమయాలు ఫిర్యాదుల అధికారి పేజీలో ఉన్నాయి. | వసతి, బుకింగ్ లేదా మీ ఖాతా గురించి ప్రశ్నలు ఉంటే మా ఫిర్యాదుల అధికారికి రాయండి. వారి ఇమెయిల్, స్పందించే సమయాలు ఫిర్యాదుల అధికారి పేజీలో ఉన్నాయి. | grievance page shows email and response times, no phone |
| `help.tab.owner` | te | ఆస్తి యజమానులు | ప్రాపర్టీ యజమానులు | Property = ప్రాపర్టీ elsewhere |
| `help.topic.listing` | te | మీ ఆస్తిని లిస్ట్ చేయడం | మీ ప్రాపర్టీని లిస్ట్ చేయడం | Property = ప్రాపర్టీ elsewhere |
| `safety.lead` | te | Verified బ్యాడ్జ్ ఇచ్చే ముందు మేము నివాసాలను ఎలా తనిఖీ చేస్తాం, చెల్లించే ముందు మీకు ఏం కనిపిస్తుంది, ఏదైనా తప్పుగా ఉంటే ఏం చేయాలి. | 'ధృవీకరించబడింది' బ్యాడ్జ్ ఇచ్చే ముందు మేము నివాసాలను ఎలా తనిఖీ చేస్తాం, చెల్లించే ముందు మీకు ఏం కనిపిస్తుంది, ఏదైనా తప్పుగా ఉంటే ఏం చేయాలి. | translated the badge name, in quotes |
| `safety.verify.sub` | te | Verified బ్యాడ్జ్ ఇచ్చే ముందు మా బృందం ప్రతి పత్రాన్నీ తనిఖీ చేస్తుంది. ప్రతి బ్యాడ్జ్ ఏం తనిఖీ చేశామో చూపిస్తుంది; గడువు ముగిస్తే అదీ చెబుతుంది. | 'ధృవీకరించబడింది' బ్యాడ్జ్ ఇచ్చే ముందు మా బృందం ప్రతి పత్రాన్నీ తనిఖీ చేస్తుంది. ప్రతి బ్యాడ్జ్ ఏం తనిఖీ చేశామో చూపిస్తుంది; గడువు ముగిస్తే అదీ చెబుతుంది. | translated the badge name, in quotes |
| `owners.title` | te | బెడ్లను త్వరగా నింపండి, మీ ఆస్తిని ఒకే చోట నడపండి | బెడ్లను త్వరగా నింపండి, మీ ప్రాపర్టీని ఒకే చోట నడపండి | Property = ప్రాపర్టీ elsewhere |
| `owners.lead` | te | నిజమైన ఖాళీలతో మీ ఆస్తిని లిస్ట్ చేయండి; సందర్శనలు, బుకింగ్‌లు తీసుకోండి; అద్దె వసూలు చేయండి; పోలీస్ రిజిస్టర్ ఉంచండి — వెబ్‌లో, తెలుగు లేదా ఇంగ్లీష్‌లో. | నిజమైన ఖాళీలతో మీ ప్రాపర్టీని లిస్ట్ చేయండి; సందర్శనలు, బుకింగ్‌లు తీసుకోండి; అద్దె వసూలు చేయండి; పోలీస్ రిజిస్టర్ ఉంచండి — వెబ్‌లో, తెలుగు లేదా ఇంగ్లీష్‌లో. | Property = ప్రాపర్టీ elsewhere |
| `owners.steps.1.title` | te | మీ ఆస్తిని జోడించండి | మీ ప్రాపర్టీని జోడించండి | Property = ప్రాపర్టీ elsewhere |
| `pricing.title` | te | ఆస్తి యజమానులకు ధరలు | ప్రాపర్టీ యజమానులకు ధరలు | Property = ప్రాపర్టీ elsewhere |
| `app.title` | te | ఆస్తి యజమానుల కోసం NivasGo యాప్ | ప్రాపర్టీ యజమానుల కోసం NivasGo యాప్ | Property = ప్రాపర్టీ elsewhere |
| `tp.showAll` | te | అన్ని సంఖ్యలు చూపించు | అన్ని సంఖ్యలు చూపించండి | respectful మీరు form |
| `help.a.request-to-book.title` | te | Request to book ఎలా పనిచేస్తుంది? | బుక్ చేయడానికి అభ్యర్థన ఎలా పనిచేస్తుంది? | untranslated 'Request to book' |
| `help.a.change-language.summary` | te | సైట్ పైభాగంలో, ఫోన్‌లో అయితే మెనూలో ఉన్న భాష ఎంపిక వాడండి. NivasGo ఇంగ్లీష్, తెలుగులో పనిచేస్తుంది. | సైట్ పైభాగంలో, ఫోన్‌లో అయితే మెనూలో ఉన్న భాష ఎంపిక వాడండి. NivasGo ఇంగ్లీష్, తెలుగు, హిందీలో పనిచేస్తుంది. | Hindi is also offered |
| `help.a.get-verified.summary` | te | నిబంధనల పత్రాలులో మీ లైసెన్సులు, నమోదులు అప్‌లోడ్ చేసి, ప్రతి వారం CCTV తనిఖీ చేయండి. ప్రతి పత్రాన్ని మా బృందం ధృవీకరిస్తుంది. | నిబంధనల పత్రాలలో మీ లైసెన్సులు, నమోదులు అప్‌లోడ్ చేసి, ప్రతి వారం CCTV తనిఖీ చేయండి. ప్రతి పత్రాన్ని మా బృందం ధృవీకరిస్తుంది. | grammar: locative plural |
| `help.a.payout-timing.summary` | te | పేమెంట్ గేట్‌వే తన సాధారణ సెటిల్‌మెంట్ సమయంలో ప్రతి చెల్లింపును మీ బ్యాంక్ ఖాతాకు జమ చేస్తుంది. ప్రతిదీ చెల్లింపులులో కనిపిస్తుంది. | పేమెంట్ గేట్‌వే తన సాధారణ సెటిల్‌మెంట్ సమయంలో ప్రతి చెల్లింపును మీ బ్యాంక్ ఖాతాకు జమ చేస్తుంది. ప్రతిదీ చెల్లింపుల పేజీలో కనిపిస్తుంది. | grammar: locative plural |
| `filters.apply` | te | ఫలితాలు చూపించు | ఫలితాలు చూపించండి | respectful మీరు form |
| `search.showMap` | te | మ్యాప్ చూపించు | మ్యాప్ చూపించండి | respectful మీరు form |
| `search.showList` | te | జాబితా చూపించు | జాబితా చూపించండి | respectful మీరు form |
| `listing.noBedsNow` | te | ఇప్పుడు ఖాళీ పడకలు లేవు | ఇప్పుడు ఖాళీ బెడ్లు లేవు | 'bed' is బెడ్ everywhere else |
| `room.perBed` | te | ఒక్క బెడ్ / నెలకు | ఒక బెడ్‌కు / నెలకు | wrong 'ఒక్క'; match perBedMonth |
| `check.cctvResult` | te | {total}లో {working} కెమెరాలు · {date} | {total}లో {working} కెమెరాలు పనిచేస్తున్నాయి · {date} | 'working' was dropped |
| `seo.listingDescription` | te | {name}, {locality}, {city}: {price} నుండి {beds}. గదులు, భోజనం, నియమాలు, ధృవీకరణ. బ్రోకరేజ్ లేదు. | {name}, {locality}, {city}: {beds}, ఒక బెడ్‌కు నెలకు {price} నుండి. గదులు, భోజనం, నియమాలు, ధృవీకరణ. బ్రోకరేజ్ లేదు. | price read as attached to bed count; 'per bed / month' was dropped |
| `today.showProperties` | te | Today లో చూపే ప్రాపర్టీలు | ఈరోజు పేజీలో చూపే ప్రాపర్టీలు | untranslated 'Today' |
| `oc.rooms.beds` | te | బెడ్‌లు ({count}) | బెడ్లు ({count}) | consistent spelling of beds |
| `meter.list.empty` | te | ప్రస్తుత నివాసులు లేరు. | ప్రస్తుత నివాసితులు లేరు. | residents = నివాసితులు elsewhere |
| `meter.split` | te | గదిలోని నివాసులకు ఉన్న రోజుల ప్రకారం పంచబడుతుంది. | గదిలోని నివాసితులకు ఉన్న రోజుల ప్రకారం పంచబడుతుంది. | residents = నివాసితులు elsewhere |
| `meter.list.split` | te | గదిలోని నివాసులకు ఉన్న రోజుల ప్రకారం పంచబడుతుంది. | గదిలోని నివాసితులకు ఉన్న రోజుల ప్రకారం పంచబడుతుంది. | residents = నివాసితులు elsewhere |
| `sim.note` | te | పరీక్ష విధానం: ఈ పేజీ చెల్లింపు గేట్‌వేకు బదులు. నిజమైన డబ్బు కదలదు. | పరీక్ష విధానం: ఈ పేజీ చెల్లింపు గేట్‌వేకు బదులు. ఎలాంటి డబ్బు తీసుకోము. | 'money does not move' is unnatural for 'nothing is charged' |
| `oc.pay.billedMonth` | te | {month} అద్దె {count} మంది నివాసితులకు జోడించాం. ఇన్వాయిస్‌లు తయారయ్యాయి. | {month} అద్దె {count} మంది నివాసితులకు జోడించాం. ఇన్‌వాయిస్‌లు తయారయ్యాయి. | consistent spelling of invoice |
| `oc.pay.billedMonthOne` | te | {month} అద్దె 1 నివాసికి జోడించాం. ఇన్వాయిస్ తయారైంది. | {month} అద్దె 1 నివాసికి జోడించాం. ఇన్‌వాయిస్ తయారైంది. | consistent spelling of invoice |
| `error.review_contains_contact` | te | దయచేసి ఫోన్ నంబర్లు, ఈమెయిల్‌లు, లింక్‌లు తీసివేయండి. | దయచేసి ఫోన్ నంబర్లు, ఇమెయిల్‌లు, లింక్‌లు తీసివేయండి. | email spelled ఇమెయిల్ elsewhere |
| `admin.fin.refundsStuckAlert` | te | {count} వాపసులు అడిగి 30 రోజులైనా ఇంకా ప్రాసెస్ అవుతున్నాయి. సరిచూడడం (reconcile) ఇకపై వీటిని తనిఖీ చేయదు: ప్రతి దాన్నీ గేట్‌వేతో తనిఖీ చేయండి. | {count} వాపసులు అడిగి 30 రోజులైనా ఇంకా ప్రాసెస్ అవుతున్నాయి. ఆటోమేటిక్ సరిపోల్చడం ఇకపై వీటిని తనిఖీ చేయదు: ప్రతి దాన్నీ గేట్‌వేతో తనిఖీ చేయండి. | untranslated 'reconcile' |
| `admin.fin.feeHelp` | te | డిఫాల్ట్‌గా ఆఫ్. ఆన్ చేస్తే, కొత్త చెల్లింపుల్లో నిర్వాహకుడి భాగం నుంచి తీసుకుంటారు (అద్దెదారు చెల్లించే మొత్తానికి కలపరు), ఇన్వాయిస్‌లో చూపిస్తారు. | డిఫాల్ట్‌గా ఆఫ్. ఆన్ చేస్తే, కొత్త చెల్లింపుల్లో నిర్వాహకుడి భాగం నుంచి తీసుకుంటారు (అద్దెదారు చెల్లించే మొత్తానికి కలపరు), ఇన్‌వాయిస్‌లో చూపిస్తారు. | consistent spelling of invoice |
| `error.listing_suspended` | te | NivasGo ఈ జాబితాను నిలిపివేసింది. కారణం చూడండి; తిరిగి అనుమతికి సహాయాన్ని సంప్రదించండి. | NivasGo ఈ జాబితాను నిలిపివేసింది. కారణం చూడండి; తిరిగి అనుమతికి సపోర్ట్‌ను సంప్రదించండి. | 'contact support' was rendered as 'contact help' |
| `oc.le.suspended` | te | NivasGo ఈ జాబితాను దాచింది: {reason}. సరిచేయడానికి సహాయాన్ని సంప్రదించండి. | NivasGo ఈ జాబితాను దాచింది: {reason}. సరిచేయడానికి సపోర్ట్‌ను సంప్రదించండి. | 'contact support' was rendered as 'contact help' |
| `password.show` | te | చూపించు | చూపించండి | respectful మీరు form |
| `password.hide` | te | దాచు | దాచండి | respectful మీరు form |
| `error.authority_email_not_government` | te | అధికారికి ప్రభుత్వ డొమైన్‌లో (gov.in లేదా nic.in) ధృవీకరించిన ఇమెయిల్ ఉండాలి. వారు ముందుగా సైన్ ఇన్ చేసి తమ ఖాతాలో దాన్ని జోడించాలి. | అధికారికి ప్రభుత్వ డొమైన్‌లో (gov.in లేదా nic.in) ధృవీకరించిన ఇమెయిల్ ఉండాలి. వారు ముందుగా లాగిన్ అయి తమ ఖాతాలో దాన్ని జోడించాలి. | one wording for log in (not "sign in") |
| `authp.officerHelp` | te | అధికారి ముందుగా ఈ మొబైల్‌తో NivasGo లో సైన్ ఇన్ చేసి అధికారిక ఇమెయిల్‌ను (gov.in లేదా nic.in) ధృవీకరించాలి. మీరు అధికారిని చేర్చినప్పుడు మిగతా అడ్మిన్లందరికీ ఇమెయిల్ వెళ్తుంది. | అధికారి ముందుగా ఈ మొబైల్‌తో NivasGo లో లాగిన్ అయి అధికారిక ఇమెయిల్‌ను (gov.in లేదా nic.in) ధృవీకరించాలి. మీరు అధికారిని చేర్చినప్పుడు మిగతా అడ్మిన్లందరికీ ఇమెయిల్ వెళ్తుంది. | one wording for log in (not "sign in") |
| `admin.pr.plansHelp` | te | GSTకి ముందు జాబితా ధరలు. సంవత్సర ధర సాధారణంగా నెల ధరకు 10 రెట్లు. రెన్యువల్ వరకు యజమానుల ధర మారదు; ధర పెరిగితే 30 రోజుల ముందే ఈమెయిల్‌లో, యాప్‌లో చెబుతాము. | GSTకి ముందు జాబితా ధరలు. వార్షిక ధర సాధారణంగా నెల ధరకు 10 రెట్లు. రెన్యువల్ వరకు యజమానుల ధర మారదు; ధర పెరిగితే 30 రోజుల ముందే ఇమెయిల్‌లో, యాప్‌లో చెబుతాము. | email spelled ఇమెయిల్ elsewhere; match Annual label |
| `admin.pr.catHelp` | te | యజమానులు అద్దెకు ఇచ్చే పడకల సంఖ్య (అన్ని ప్రాపర్టీలు కలిపి) బట్టి వర్గంలోకి వస్తారు. కారణంతో ఒక యజమాని వర్గాన్ని చేతితో మార్చవచ్చు. | యజమానులు అద్దెకు ఇచ్చే బెడ్ల సంఖ్య (అన్ని ప్రాపర్టీలు కలిపి) బట్టి వర్గంలోకి వస్తారు. కారణంతో ఒక యజమాని వర్గాన్ని చేతితో మార్చవచ్చు. | 'bed' is బెడ్ everywhere else |
| `admin.pr.bandRange` | te | {min}–{max} పడకలు | {min}–{max} బెడ్లు | 'bed' is బెడ్ everywhere else |
| `admin.pr.bandOpen` | te | {min} లేదా అంతకంటే ఎక్కువ పడకలు | {min} లేదా అంతకంటే ఎక్కువ బెడ్లు | 'bed' is బెడ్ everywhere else |
| `admin.pr.smallMax` | te | చిన్నది: గరిష్ఠ పడకలు | చిన్నది: గరిష్ఠ బెడ్లు | 'bed' is బెడ్ everywhere else |
| `admin.pr.mediumMax` | te | మధ్యస్థం: గరిష్ఠ పడకలు | మధ్యస్థం: గరిష్ఠ బెడ్లు | 'bed' is బెడ్ everywhere else |
| `admin.pr.ownerLine` | te | {beds} పడకలు · {plan} · చేరింది {date} | {beds} బెడ్లు · {plan} · చేరింది {date} | 'bed' is బెడ్ everywhere else |
| `admin.pr.byBeds` | te | పడకల బట్టి | బెడ్ల బట్టి | 'bed' is బెడ్ everywhere else |
| `admin.pr.cycle.annual` | te | సంవత్సరం | వార్షికం | 'Annual' was 'year' (noun) |
| `admin.pr.facts` | te | {name}: {beds} పడకలు · {band}{overridden} · చేరింది {date} | {name}: {beds} బెడ్లు · {band}{overridden} · చేరింది {date} | 'bed' is బెడ్ everywhere else |
| `billing.cycle.annual` | te | సంవత్సరం | వార్షికం | 'Annual' was 'year' (noun) |
| `billing.annualSaves` | te | సంవత్సరం: 10 నెలలకు చెల్లించి 12 నెలలు పొందండి. | వార్షికం: 10 నెలలకు చెల్లించి 12 నెలలు పొందండి. | match Annual label |
| `billing.changeCycle` | te | నెలవారీ / సంవత్సరం మార్చండి | నెలవారీ / వార్షికం మార్చండి | match Annual label |
| `billing.feature.rent_reminders` | te | WhatsApp, SMSలో బాకీ అద్దె గుర్తింపులు | WhatsApp, SMSలో బాకీ అద్దె రిమైండర్లు | mistranslation: గుర్తింపు means identification, not reminder |
| `today.short.addExpense` | te | ఖర్చు జోడించు | కొత్త ఖర్చు | informal imperative; short label |
| `today.short.addTask` | te | పని జోడించు | కొత్త పని | informal imperative; short label |
| `tasks.field.titleHint` | te | ఉదాహరణ: రూమ్ 102లో గీజర్ బాగు చేయించండి | ఉదాహరణ: గది 102లో గీజర్ బాగు చేయించండి | room = గది elsewhere |
| `tasks.field.repeat` | te | మళ్ళీ | పునరావృతం | consistent spelling of మళ్లీ; 'మళ్లీ' (again) is not a field label for Repeat |
| `tasks.repeat.none` | te | మళ్ళీ రాదు | పునరావృతం కాదు | consistent spelling of మళ్లీ; 'does not come again' is unnatural |
| `tasks.saved.reopened` | te | పని మళ్ళీ తెరిచాం. ఇది మళ్ళీ జాబితాలో ఉంది. | పని మళ్లీ తెరిచాం. ఇది మళ్లీ జాబితాలో ఉంది. | consistent spelling of మళ్లీ |
| `tasks.title.police_verification` | te | కొత్త నివాసుల పోలీసు ధృవీకరణ | కొత్త నివాసితుల పోలీసు ధృవీకరణ | residents = నివాసితులు elsewhere |
| `tasks.reason.rent_overdue` | te | {count} మంది నివాసుల అద్దె 5 రోజులకు పైగా బాకీ ఉంది: మొత్తం {amount}. | {count} మంది నివాసితుల అద్దె 5 రోజులకు పైగా బాకీ ఉంది: మొత్తం {amount}. | residents = నివాసితులు elsewhere |
| `tasks.reason.hold_expiring` | te | {booking}: రూమ్ {room}, బెడ్ {bed}. గడువు {time}కి ముగుస్తుంది. | {booking}: గది {room}, బెడ్ {bed}. గడువు {time}కి ముగుస్తుంది. | room = గది elsewhere |
| `tasks.reason.on_notice` | te | {stay}: రూమ్ {room}, బెడ్ {bed}. {date}న వెళ్లిపోవడం. | {stay}: గది {room}, బెడ్ {bed}. {date}న వెళ్లిపోవడం. | room = గది elsewhere |
| `tasks.reason.police_pending` | te | {count} మంది నివాసుల పోలీసు ధృవీకరణ ఇంకా కాలేదు. | {count} మంది నివాసితుల పోలీసు ధృవీకరణ ఇంకా కాలేదు. | residents = నివాసితులు elsewhere |
| `room.perRoom` | te | ఒక్క గదికి / నెలకు | ఒక గదికి / నెలకు | 'ఒక్క' means 'only one' |
| `error.task_not_reopenable` | te | కారణం తీరినందున NivasGo ఈ పనిని మూసింది. కారణం మళ్ళీ వస్తే కొత్త పని తెరుచుకుంటుంది. | కారణం తీరినందున NivasGo ఈ పనిని మూసింది. కారణం మళ్లీ వస్తే కొత్త పని తెరుచుకుంటుంది. | consistent spelling of మళ్లీ |
| `book.show` | te | చూపించు | చూపించండి | respectful మీరు form |
| `book.more` | te | పాత ఎంట్రీలు చూపించు | పాత ఎంట్రీలు చూపించండి | respectful మీరు form |
| `staff.help` | te | మీ ప్రాపర్టీలలో పనిచేసే వారు. జీతం, అడ్వాన్సులు ఆదాయం & ఖర్చులులో (జీతాలు) చేరతాయి. | మీ ప్రాపర్టీలలో పనిచేసే వారు. జీతం, అడ్వాన్సులు ఆదాయం & ఖర్చులలో (జీతాలు) చేరతాయి. | grammar: locative plural |
| `claims.filterLabel` | te | చూపించు | చూపించండి | respectful మీరు form |
| `claims.more` | te | మరిన్ని క్లెయిమ్‌లు చూపించు | మరిన్ని క్లెయిమ్‌లు చూపించండి | respectful మీరు form |
| `cp.mineSub` | te | {property}లో ఏదైనా పాడైందా లేదా సరిగ్గా లేదా? ఇక్కడ యజమానికి చెప్పండి, ఏమి జరుగుతుందో చూడండి. | {property}లో ఏదైనా పాడైందా లేదా సరిగ్గా పనిచేయడం లేదా? ఇక్కడ యజమానికి చెప్పండి, ఏమి జరుగుతుందో చూడండి. | garbled 'లేదా సరిగ్గా లేదా' |
| `cp.descriptionHint` | te | ఉదాహరణ: రూమ్ 102 బాత్రూమ్ ట్యాప్ రాత్రంతా కారుతోంది. | ఉదాహరణ: గది 102 బాత్రూమ్ ట్యాప్ రాత్రంతా కారుతోంది. | room = గది elsewhere |
| `cp.where` | te | రూమ్ {room}, బెడ్ {bed} | గది {room}, బెడ్ {bed} | room = గది elsewhere |
| `cp.whereWho` | te | రూమ్ {room}, బెడ్ {bed} · {name} | గది {room}, బెడ్ {bed} · {name} | room = గది elsewhere |
| `cp.cost.help` | te | ఈ ఫిర్యాదు రిఫరెన్స్‌తో మరమ్మతుల ఖర్చుగా ఆదాయం & ఖర్చులులో చేరుతుంది. | ఈ ఫిర్యాదు రిఫరెన్స్‌తో మరమ్మతుల ఖర్చుగా ఆదాయం & ఖర్చులలో చేరుతుంది. | grammar: locative plural |
| `cp.costSaved` | te | మరమ్మతు ఖర్చు ఆదాయం & ఖర్చులులో నమోదైంది. | మరమ్మతు ఖర్చు ఆదాయం & ఖర్చులలో నమోదైంది. | grammar: locative plural |
| `oc.addProperty.intro` | te | రూమ్‌లు, ఆమోదించిన ఫోటో వచ్చే వరకు ఇది సెర్చ్‌లో కనిపించదు. తర్వాత దాని రూమ్‌లు, అద్దె జోడిస్తారు. | గదులు, ఆమోదించిన ఫోటో వచ్చే వరకు ఇది సెర్చ్‌లో కనిపించదు. తర్వాత దాని గదులు, అద్దె జోడిస్తారు. | room = గది elsewhere |
| `uo.recv.paid` | te | {date} చెల్లించారు | {date}న చెల్లించారు | missing date postposition |
| `uo.recv.blocked.deposit_settled` | te | ఈ డిపాజిట్ వెళ్లిపోయే సమయంలో పరిష్కరించబడింది. | ఈ డిపాజిట్ వెళ్లిపోయే సమయంలో సెటిల్ చేశారు. | 'settled' deposit rendered as 'problem solved' |
| `uo.refund.why.booking_cancelled` | te | బుకింగ్ రద్దయింది, కాబట్టి బుకింగ్ మొత్తం మీ UPI యాప్‌కు తిరిగి పంపబడింది | బుకింగ్ రద్దయింది, కాబట్టి బుకింగ్ మొత్తం మీకు UPI ద్వారా తిరిగి పంపబడుతుంది | the owner sends the money back by UPI; "sent back to your UPI app" read oddly |
| `uo.refund.why.no_bed_held` | te | ఈ చెల్లింపుకు ఏ బెడ్ ఉంచబడలేదు, కాబట్టి అది మీ UPI యాప్‌కు తిరిగి పంపబడింది | ఈ చెల్లింపుకు ఏ బెడ్ ఉంచబడలేదు, కాబట్టి అది మీకు UPI ద్వారా తిరిగి పంపబడుతుంది | the owner sends the money back by UPI; "sent back to your UPI app" read oddly |
| `uo.reason.upi_waiting_check` | te | మీ UPI ID తనిఖీ కోసం NivasGo కోసం వేచి ఉంది | NivasGo మీ UPI ID తనిఖీ చేయాల్సి ఉంది | garbled double 'కోసం' |
| `admin.ctl.allow` | te | అనుమతించు | అనుమతించండి | respectful మీరు form |
| `admin.ctl.stop` | te | ఆపు | ఆపండి | respectful మీరు form |
| `accept.rent` | te | {rent} ఒక్క బెడ్ / నెలకు | {rent} ఒక బెడ్‌కు / నెలకు | wrong 'ఒక్క'; match perBedMonth |
| `pe.autofix` | te | ఆటో సరిచేయి | ఆటో సవరణ | informal/odd imperative |
| `pe.warn.dark` | te | ఈ ఫోటో చీకటిగా ఉంది, గది సరిగా కనిపించకపోవచ్చు. ఆటో సరిచేయి వాడండి లేదా వెలుగు పెంచండి. | ఈ ఫోటో చీకటిగా ఉంది, గది సరిగా కనిపించకపోవచ్చు. ఆటో సవరణ వాడండి లేదా వెలుగు పెంచండి. | match Auto-fix button |
| `upay.for.rent` | te | {place} లో పెండింగ్ అద్దె | {place} లో బాకీ అద్దె | Pending rent = బాకీ అద్దె |
| `upay.reason.upi_waiting_check` | te | యజమాని UPI IDని నివాస్‌గో ఇంకా తనిఖీ చేస్తోంది. | యజమాని UPI IDని NivasGo ఇంకా తనిఖీ చేస్తోంది. | brand name stays in Latin |
| `upay.reason.online_paused` | te | ఇక్కడ ఆన్‌లైన్ చెల్లింపులను నివాస్‌గో ప్రస్తుతం ఆపింది. | ఇక్కడ ఆన్‌లైన్ చెల్లింపులను NivasGo ప్రస్తుతం ఆపింది. | brand name stays in Latin |
| `upay.payTo` | te | చెల్లించాల్సినది | ఎవరికి చెల్లించాలి | 'Pay to' read as 'amount to be paid' |
| `upay.wait.n2` | te | మీకు ఇక్కడ, వాట్సాప్‌లో సందేశం వస్తుంది. | మీకు ఇక్కడ, WhatsAppలో సందేశం వస్తుంది. | brand name stays in Latin |
| `upay.report.help` | te | కనీసం 20 అక్షరాలు. నివాస్‌గో సపోర్ట్ ఇక్కడ, SMS లో సమాధానం ఇస్తుంది. | కనీసం 20 అక్షరాలు. NivasGo సపోర్ట్ ఇక్కడ, SMS లో సమాధానం ఇస్తుంది. | brand name stays in Latin |
| `upay.report.send` | te | నివాస్‌గోకు పంపండి | NivasGoకు పంపండి | brand name stays in Latin |
| `upay.report.reported` | te | మీరు {ref} తో సమస్యను తెలియజేశారు | {ref}పై మీరు సమస్యను తెలియజేశారు | garbled 'with {ref}' |
| `upay.report.answer` | te | నివాస్‌గో: {answer} | NivasGo: {answer} | brand name stays in Latin |
| `upay.report.waiting` | te | నివాస్‌గో సపోర్ట్ త్వరలో సమాధానం ఇస్తుంది. | NivasGo సపోర్ట్ త్వరలో సమాధానం ఇస్తుంది. | brand name stays in Latin |
| `invite.help.resident` | te | {name} ఈ లింక్‌ను తెరిచి లేదా QR కోడ్‌ను స్కాన్ చేసి, ఈమెయిల్, పాస్‌వర్డ్‌తో సైన్ అప్ చేయాలి. యాప్‌లో వారి నివాసం, అద్దె, రసీదులు కనిపిస్తాయి. | {name} ఈ లింక్‌ను తెరిచి లేదా QR కోడ్‌ను స్కాన్ చేసి, ఇమెయిల్, పాస్‌వర్డ్‌తో సైన్ అప్ చేయాలి. యాప్‌లో వారి నివాసం, అద్దె, రసీదులు కనిపిస్తాయి. | email spelled ఇమెయిల్ elsewhere |
| `invite.help.team` | te | {name} ఈ లింక్‌ను తెరిచి లేదా QR కోడ్‌ను స్కాన్ చేసి, ఈమెయిల్, పాస్‌వర్డ్‌తో సైన్ అప్ చేయాలి. వారికి మీ ప్రాపర్టీలో {role} అనుమతి వస్తుంది. | {name} ఈ లింక్‌ను తెరిచి లేదా QR కోడ్‌ను స్కాన్ చేసి, ఇమెయిల్, పాస్‌వర్డ్‌తో సైన్ అప్ చేయాలి. వారికి మీ ప్రాపర్టీలో {role} అనుమతి వస్తుంది. | email spelled ఇమెయిల్ elsewhere |
| `invite.team.help` | te | వార్డెన్ లేదా సిబ్బందిని పేరు, మొబైల్‌తో జోడించండి. మీ WhatsAppలో పంపడానికి ఒక్కసారి పనిచేసే లింక్ వస్తుంది; దానితో వారు తమ సొంత ఈమెయిల్, పాస్‌వర్డ్ పెట్టుకుంటారు. | వార్డెన్ లేదా సిబ్బందిని పేరు, మొబైల్‌తో జోడించండి. మీ WhatsAppలో పంపడానికి ఒక్కసారి పనిచేసే లింక్ వస్తుంది; దానితో వారు తమ సొంత ఇమెయిల్, పాస్‌వర్డ్ పెట్టుకుంటారు. | email spelled ఇమెయిల్ elsewhere |
| `invite.page.how` | te | మీ ఈమెయిల్, పాస్‌వర్డ్‌తో సైన్ అప్ లేదా లాగిన్ అయి, ఆహ్వానాన్ని అంగీకరించండి. | మీ ఇమెయిల్, పాస్‌వర్డ్‌తో సైన్ అప్ లేదా లాగిన్ అయి, ఆహ్వానాన్ని అంగీకరించండి. | email spelled ఇమెయిల్ elsewhere |
| `invite.page.notice` | te | మీరు చేరినప్పుడు {property} మీ వివరాలను NivasGoలో జోడించింది: మీ పేరు, మొబైల్, శాశ్వత చిరునామా, అత్యవసర సంప్రదింపు మరియు మాస్క్ చేసిన ID నంబర్ (పూర్తి ఆధార్ నంబర్ ఎప్పుడూ కాదు). యజమాని మరియు వారి వార్డెన్లు మీ నివాసాన్ని నడపడానికి, చట్టం కోరే నివాసుల రిజిస్టర్ ఉంచడానికి వాటిని ఉపయోగిస్తారు. మేము మీ డేటాను అమ్మము, ప్రకటనలకు ఉపయోగించము. ఖాతా నుంచి మీ డేటాను చూడవచ్చు, సరిచేయవచ్చు లేదా తొలగించమని అడగవచ్చు. | మీరు చేరినప్పుడు {property} మీ వివరాలను NivasGoలో జోడించింది: మీ పేరు, మొబైల్, శాశ్వత చిరునామా, అత్యవసర సంప్రదింపు మరియు మాస్క్ చేసిన ID నంబర్ (పూర్తి ఆధార్ నంబర్ ఎప్పుడూ కాదు). యజమాని మరియు వారి వార్డెన్లు మీ నివాసాన్ని నడపడానికి, చట్టం కోరే నివాసితుల రిజిస్టర్ ఉంచడానికి వాటిని ఉపయోగిస్తారు. మేము మీ డేటాను అమ్మము, ప్రకటనలకు ఉపయోగించము. ఖాతా నుంచి మీ డేటాను చూడవచ్చు, సరిచేయవచ్చు లేదా తొలగించమని అడగవచ్చు. | residents = నివాసితులు elsewhere |
| `error.invite_needs_email_account` | te | ముందు మీ ఖాతాకు ఈమెయిల్, పాస్‌వర్డ్ జోడించి, తర్వాత ఆహ్వానాన్ని అంగీకరించండి. | ముందు మీ ఖాతాకు ఇమెయిల్, పాస్‌వర్డ్ జోడించి, తర్వాత ఆహ్వానాన్ని అంగీకరించండి. | email spelled ఇమెయిల్ elsewhere |
| `error.forbidden` | hi | इस खाते को यहाँ पहुँच नहीं है। | इस खाते को यहां की अनुमति नहीं है। | ungrammatical 'यहाँ पहुँच नहीं है'; one spelling |
| `account.mfa.help` | hi | मालिकों और स्टाफ़ के लिए वैकल्पिक। जोड़ने के बाद, हर लॉग इन पर मालिक स्क्रीन ऐप का कोड भी माँगती हैं, ताकि सिर्फ़ आपके SIM से कोई आपकी प्रॉपर्टी का डेटा न खोल सके। | मालिकों और स्टाफ के लिए वैकल्पिक। जोड़ने के बाद, हर लॉग इन पर मालिक स्क्रीन ऐप का कोड भी माँगती हैं, ताकि सिर्फ़ आपके SIM से कोई आपकी प्रॉपर्टी का डेटा न खोल सके। | one spelling per word |
| `admin.signIn` | hi | साइन इन करें | लॉग इन करें | one wording for log in (not "sign in") |
| `help.contact.body` | hi | किसी जगह, बुकिंग या अपने खाते के बारे में सवाल हों तो हमारे शिकायत अधिकारी को लिखें। उनका ईमेल, फ़ोन और समय शिकायत अधिकारी वाले पेज पर है। | किसी जगह, बुकिंग या अपने खाते के बारे में सवाल हों तो हमारे शिकायत अधिकारी को लिखें। उनका ईमेल और जवाब का समय शिकायत अधिकारी वाले पेज पर है। | grievance page shows email and response times, no phone |
| `help.pricing.body` | hi | प्रॉपर्टी मालिकों के लिए कीमतें लॉन्च से पहले यहाँ प्रकाशित की जाएंगी। | प्रॉपर्टी मालिकों के लिए कीमतें लॉन्च से पहले यहां प्रकाशित की जाएंगी। | one spelling per word |
| `help.search.label` | hi | हेल्प में खोजें | मदद में खोजें | English 'हेल्प'; Help is मदद elsewhere |
| `help.topic.payments` | hi | भुगतान और रिफ़ंड | भुगतान और रिफंड | one spelling per word |
| `admin.support.none` | hi | यहाँ कोई टिकट नहीं है। | यहां कोई टिकट नहीं है। | one spelling per word |
| `safety.check.cctv.text` | hi | फ़ोटो में कैमरे चलते दिखते हैं, साथ में पिछली जाँच की तारीख़। | फ़ोटो में कैमरे चलते दिखते हैं, साथ में पिछली जाँच की तारीख। | one spelling per word |
| `app.f.beds` | hi | हर बेड और उसमें कौन है, यह देखें, और बेड को उपलब्ध करें। | हर बेड और उसमें कौन है, यह देखें, और बेड को उपलब्ध चिह्नित करें। | 'बेड को उपलब्ध करें' mistranslates 'mark available' |
| `app.f.movein` | hi | निवासियों को फ्रंट डेस्क पर मूव-इन कराएँ; वे अपने इनवाइट लिंक पर या कागज़ पर गोपनीयता सूचना से सहमत होते हैं। | निवासियों को फ्रंट डेस्क पर मूव-इन कराएँ; वे अपने इन्वाइट लिंक पर या कागज़ पर गोपनीयता सूचना से सहमत होते हैं। | इनवाइट/इन्वाइट consistency |
| `help.a.request-to-book.summary` | hi | कमरे का प्रकार और मूव-इन तारीख़ चुनकर अनुरोध भेजें। मालिक के स्वीकार करने तक आपको कुछ नहीं देना। | कमरे का प्रकार और मूव-इन तारीख चुनकर अनुरोध भेजें। मालिक के स्वीकार करने तक आपको कुछ नहीं देना। | one spelling per word |
| `help.a.cancel-a-request.summary` | hi | बुकिंग और विज़िट में उसे खोलें, अनुरोध रद्द करें चुनें और कारण बताएँ। ऑनलाइन दी गई बुकिंग राशि पूरी वापस होती है। | बुकिंग और विज़िट में उसे खोलें, “अनुरोध रद्द करें” चुनें और कारण बताएँ। ऑनलाइन दी गई बुकिंग राशि पूरी वापस होती है। | quote button name so sentence reads |
| `help.a.refunds.title` | hi | रिफ़ंड कैसे काम करते हैं? | रिफंड कैसे काम करते हैं? | one spelling per word |
| `help.a.report-a-problem.summary` | hi | बुकिंग और विज़िट में बुकिंग पर समस्या की रिपोर्ट करें इस्तेमाल करें, या शिकायत अधिकारी को लिखें। हम जो पाएँगे, उसके साथ जवाब देंगे। | बुकिंग और विज़िट में अपनी बुकिंग पर “समस्या की रिपोर्ट करें” चुनें, या शिकायत अधिकारी को लिखें। हम जो पाएँगे, उसके साथ जवाब देंगे। | garbled 'करें इस्तेमाल करें' |
| `help.a.change-language.summary` | hi | साइट हेडर में भाषा स्विच इस्तेमाल करें, या फ़ोन पर मेन्यू में। NivasGo अंग्रेज़ी और तेलुगु में चलता है। | साइट हेडर में भाषा स्विच इस्तेमाल करें, या फ़ोन पर मेन्यू में। NivasGo अंग्रेज़ी, तेलुगु और हिंदी में चलता है। | Hindi is also offered |
| `help.a.move-in-a-resident.summary` | hi | बेड चुनें, निवासी की जानकारी, फिर किराया और डिपॉज़िट जोड़ें। उनकी सहमति हस्ताक्षर किए कागज़ फ़ॉर्म पर दर्ज करें, या मूव-इन के बाद ऐप इनवाइट भेजें ताकि वे लिंक पर सहमत हों। | बेड चुनें, निवासी की जानकारी, फिर किराया और डिपॉज़िट जोड़ें। उनकी सहमति हस्ताक्षर किए कागज़ फ़ॉर्म पर दर्ज करें, या मूव-इन के बाद ऐप इन्वाइट भेजें ताकि वे लिंक पर सहमत हों। | इनवाइट/इन्वाइट consistency |
| `help.owners.body` | hi | अपनी प्रॉपर्टी जोड़ें से अपनी प्रॉपर्टी, कमरे और फ़ोटो जोड़ें। लिस्टिंग खोज में दिखने से पहले हमारी टीम आपके दस्तावेज़ और फ़ोटो जाँचती है। | “अपनी प्रॉपर्टी जोड़ें” से अपनी प्रॉपर्टी, कमरे और फ़ोटो जोड़ें। लिस्टिंग खोज में दिखने से पहले हमारी टीम आपके दस्तावेज़ और फ़ोटो जाँचती है। | quote button name so sentence reads |
| `home.hero.lead` | hi | पीजी, हॉस्टल, को-लिविंग और छात्र आवास — हर एक सत्यापित, असली उपलब्धता के साथ। बुक करने से पहले देखें। कोई ब्रोकरेज नहीं। | PG, हॉस्टल, को-लिविंग और छात्र आवास — हर एक सत्यापित, असली उपलब्धता के साथ। बुक करने से पहले देखें। कोई ब्रोकरेज नहीं। | PG written consistently |
| `home.search.wherePlaceholder` | hi | इलाका, लैंडमार्क, कॉलेज या ऑफ़िस | इलाका, कॉलेज या दफ़्तर | added 'landmark' not in English; office is दफ़्तर |
| `home.availableSub` | hi | रहने वालों के आने-जाने पर मालिक बेड अपडेट करते हैं। | निवासियों के आने-जाने पर मालिक बेड अपडेट करते हैं। | Resident = निवासी |
| `home.how.s2.text` | hi | अपनी सुविधा का समय चुनें। मालिक पुष्टि करता है, और कुछ भी भुगतान करने से पहले आप जगह देखते हैं। | अपनी सुविधा का समय चुनें। मालिक पुष्टि करते हैं, और कुछ भी भुगतान करने से पहले आप जगह देखते हैं। | respectful plural for owner |
| `home.how.s3.title` | hi | बुकिंग का अनुरोध करें | बुक करने का अनुरोध करें | glossary: Request to book |
| `home.owners.text` | hi | कमरे और बेड, विज़िट, बुकिंग, किराया, रहने वाले और पुलिस सत्यापन — वेब पर और तेलुगु व अंग्रेज़ी ऐप में। | कमरे और बेड, विज़िट, बुकिंग, किराया, निवासी और पुलिस सत्यापन — वेब पर और तेलुगु व अंग्रेज़ी ऐप में। | Resident = निवासी |
| `card.mealsN` | hi | {n} समय खाना | {n} बार खाना | '{n} समय खाना' is unnatural |
| `value.realtime.title` | hi | तुरंत उपलब्धता | लाइव उपलब्धता | 'तुरंत उपलब्धता' means instant availability |
| `filters.moveIn` | hi | मूव-इन तारीख़ | मूव-इन तारीख | one spelling per word |
| `kinds.pg` | hi | पीजी | PG | PG written consistently |
| `search.startsFrom` | hi | शुरुआत | शुरुआती कीमत | 'शुरुआत' means beginning, not starting price |
| `shortlist.empty` | hi | अभी कुछ शॉर्टलिस्ट नहीं है। यहाँ जोड़ने के लिए लिस्टिंग पर दिल दबाएँ। | अभी कुछ शॉर्टलिस्ट नहीं है। यहां जोड़ने के लिए लिस्टिंग पर दिल दबाएँ। | one spelling per word |
| `reviews.basis` | hi | यहाँ 30+ दिन रहे लोगों के {n} रिव्यू | यहां 30+ दिन रहे लोगों के {n} रिव्यू | one spelling per word |
| `reviews.basisOne` | hi | यहाँ 30+ दिन रहे एक व्यक्ति का 1 रिव्यू | यहां 30+ दिन रहे एक व्यक्ति का 1 रिव्यू | one spelling per word |
| `book.moveIn` | hi | मूव-इन तारीख़ | मूव-इन तारीख | one spelling per word |
| `book.payInfo.one` | hi | अभी कुछ न दें। मालिक के स्वीकार करने पर बुकिंग राशि देने के लिए आपको 1 घंटे मिलते हैं; यह आपके पहले महीने के किराए में समायोजित होती है। | अभी कुछ न दें। मालिक के स्वीकार करने पर बुकिंग राशि देने के लिए आपको 1 घंटा मिलता है; यह आपके पहले महीने के किराए में समायोजित होती है। | singular agreement: 1 घंटा |
| `ref.refund` | hi | रिफ़ंड संदर्भ {ref} | रिफंड संदर्भ {ref} | one spelling per word |
| `bookings.payOwner` | hi | मालिक को {amount} बुकिंग राशि (UPI या नकद) दें और उनसे प्राप्त दर्ज करने को कहें। यह आपके पहले महीने के किराए में समायोजित होती है। | मालिक को {amount} बुकिंग राशि (UPI या नकद) दें और उनसे इसे “मिल गई” दर्ज करने को कहें। यह आपके पहले महीने के किराए में समायोजित होती है। | garbled 'प्राप्त दर्ज करने' |
| `cancel.money.owner_refunds_upi` | hi | आपने मालिक को UPI से भुगतान किया था, इसलिए मालिक {amount} आपको UPI से वापस भेजेंगे। रिफ़ंड दर्ज होने पर हम आपको बताएँगे। | आपने मालिक को UPI से भुगतान किया था, इसलिए मालिक {amount} आपको UPI से वापस भेजेंगे। रिफंड दर्ज होने पर हम आपको बताएँगे। | one spelling per word |
| `owner.noRequests` | hi | कोई खुला अनुरोध नहीं। नए विज़िट और बुकिंग अनुरोध यहाँ दिखेंगे। | कोई खुला अनुरोध नहीं। नए विज़िट और बुकिंग अनुरोध यहां दिखेंगे। | one spelling per word |
| `owner.wants` | hi | चाहते हैं | चाहिए | field label 'Wants' read as 'they want' fragment |
| `owner.stay` | hi | रहना | अवधि | 'रहना' is not a noun label for stay length |
| `decline.dates` | hi | तारीख़ें ठीक नहीं बैठतीं | तारीखें ठीक नहीं बैठतीं | one spelling per word |
| `owner.markPaid` | hi | बुकिंग राशि प्राप्त दर्ज करें | बुकिंग राशि मिली दर्ज करें | garbled 'प्राप्त दर्ज करें' |
| `error.move_in_out_of_range` | hi | अगले 90 दिन के भीतर की मूव-इन तारीख़ चुनें। | अगले 90 दिन के भीतर की मूव-इन तारीख चुनें। | one spelling per word |
| `error.room_type_not_found` | hi | यहाँ यह कमरे का प्रकार नहीं मिलता। | यहां यह कमरे का प्रकार नहीं मिलता। | one spelling per word |
| `oc.kpi.pendingDetail` | hi | {count} निवासियों का देना बाकी · इस महीने का बिल {due} | {count} निवासियों से भुगतान बाकी · इस महीने का बिल {due} | unnatural 'का देना बाकी' |
| `oc.kpi.pendingDetailOne` | hi | 1 निवासी का देना बाकी · इस महीने का बिल {due} | 1 निवासी से भुगतान बाकी · इस महीने का बिल {due} | unnatural 'का देना बाकी' |
| `oc.requestsWaiting` | hi | आपके इंतज़ार में अनुरोध | आपके जवाब के इंतज़ार में अनुरोध | 'आपके इंतज़ार में' means waiting for you to arrive |
| `today.billsOverdue` | hi | {count} देर से | {count} की तारीख निकली | 'देर से' does not mean overdue |
| `oc.staffNote` | hi | स्टाफ़ खाते सिर्फ़ पहला नाम देखते हैं। निवासी का विवरण खोलना गतिविधि लॉग में दर्ज होता है। | स्टाफ खाते सिर्फ़ पहला नाम देखते हैं। निवासी का विवरण खोलना गतिविधि लॉग में दर्ज होता है। | one spelling per word |
| `oc.notice.date` | hi | मूव-आउट की अपेक्षित तारीख़ | मूव-आउट की अपेक्षित तारीख | one spelling per word |
| `oc.res.consentInvite` | hi | {date} को ऐप इनवाइट पर सहमत (नोटिस {version}) | {date} को ऐप इन्वाइट पर सहमत (नोटिस {version}) | इनवाइट/इन्वाइट consistency |
| `oc.res.consentPending` | hi | बाकी: निवासी ने अभी गोपनीयता सूचना से सहमति नहीं दी है। ऐप इनवाइट भेजें (वे लिंक पर सहमत होते हैं) या हस्ताक्षर किया कागज़ फ़ॉर्म दर्ज करें। | बाकी: निवासी ने अभी गोपनीयता सूचना से सहमति नहीं दी है। ऐप इन्वाइट भेजें (वे लिंक पर सहमत होते हैं) या हस्ताक्षर किया कागज़ फ़ॉर्म दर्ज करें। | इनवाइट/इन्वाइट consistency |
| `oc.res.consentPendingPill` | hi | सहमति बाकी: इनवाइट भेजें | सहमति बाकी: इन्वाइट भेजें | इनवाइट/इन्वाइट consistency |
| `oc.mi.inviteNote` | hi | कागज़ फ़ॉर्म नहीं है? अभी मूव-इन करा दें। फिर निवासी के पेज से ऐप इनवाइट भेजें: वे लिंक पर गोपनीयता सूचना से सहमत होते हैं। | कागज़ फ़ॉर्म नहीं है? अभी मूव-इन करा दें। फिर निवासी के पेज से ऐप इन्वाइट भेजें: वे लिंक पर गोपनीयता सूचना से सहमत होते हैं। | इनवाइट/इन्वाइट consistency |
| `oc.mo.date` | hi | मूव-आउट तारीख़ | मूव-आउट तारीख | one spelling per word |
| `oc.mo.after` | hi | बेड तुरंत उपलब्ध हो जाता है और खोज में दिखता है। पूरी हो चुकी प्रविष्टियाँ बदली नहीं जा सकतीं, सिर्फ़ कारण के साथ पलटी जा सकती हैं। | बेड तुरंत उपलब्ध हो जाता है और खोज में दिखता है। पूरी हो चुकी प्रविष्टियाँ बदली नहीं जा सकतीं, सिर्फ़ कारण के साथ उलटी जा सकती हैं। | Reverse named उलट in the book screens |
| `oc.set.pendingNote` | hi | डिपॉज़िट से नहीं काटा गया। निवासी देते हैं तो भुगतान में भुगतान दर्ज करें। | डिपॉज़िट से नहीं काटा गया। निवासी देते हैं तो “भुगतान” में इसे दर्ज करें। | garbled 'भुगतान में भुगतान' |
| `oc.comp.issued` | hi | जारी होने की तारीख़ | जारी होने की तारीख | one spelling per word |
| `oc.comp.expires` | hi | समाप्ति की तारीख़ (वैकल्पिक) | समाप्ति की तारीख (वैकल्पिक) | one spelling per word |
| `role.staff` | hi | स्टाफ़ | स्टाफ | one spelling per word |
| `oc.team.phoneEnds` | hi | मोबाइल का अंत {digits} | {digits} पर खत्म होने वाला मोबाइल | 'मोबाइल का अंत' means the mobile's end |
| `error.meter_reading_month_invalid` | hi | रीडिंग की तारीख आज या उससे पहले की होनी चाहिए (अपना मीटर: आने की तारीख से पहले नहीं)। | रीडिंग की तारीख आज या उससे पहले की होनी चाहिए (अपना मीटर: मूव-इन से पहले नहीं)। | glossary: Move-in |
| `meter.note` | hi | यूनिट × {rate} प्रति यूनिट बकाया किराये में जुड़ता है। | यूनिट × {rate} प्रति यूनिट बकाया किराए में जुड़ता है। | किराये/किराए consistency |
| `error.bed_conflict` | hi | यह बेड उन तारीख़ों के लिए पहले से लिया जा चुका है। | यह बेड उन तारीखों के लिए पहले से लिया जा चुका है। | one spelling per word |
| `bookings.refunding` | hi | {amount} का रिफ़ंड उस खाते में आ रहा है जिससे आपने भुगतान किया ({refundDays})। | {amount} का रिफंड उस खाते में आ रहा है जिससे आपने भुगतान किया ({refundDays})। | one spelling per word |
| `payment.refunding` | hi | {amount} का रिफ़ंड उस खाते में आ रहा है जिससे आपने भुगतान किया। | {amount} का रिफंड उस खाते में आ रहा है जिससे आपने भुगतान किया। | one spelling per word |
| `oc.pay.onlineOff` | hi | अभी सेट नहीं है। बैंक खाता जोड़ने के लिए NivasGo सहायता से संपर्क करें; तब तक यहाँ भुगतान हाथ से दर्ज करें। | अभी सेट नहीं है। बैंक खाता जोड़ने के लिए NivasGo सहायता से संपर्क करें; तब तक यहां भुगतान हाथ से दर्ज करें। | one spelling per word |
| `oc.pay.reverse` | hi | पलटें | उलटें | Reverse named consistently |
| `oc.pay.reversed` | hi | पलट दिया गया। मूल प्रविष्टि कटी हुई दिखती रहती है। | उलट दिया गया। मूल प्रविष्टि कटी हुई दिखती रहती है। | Reverse named consistently |
| `entry.reversal` | hi | पलटा गया | उलटाव | Reversal named consistently |
| `error.online_move_in_far` | hi | बुकिंग राशि ऑनलाइन सिर्फ़ मूव-इन तारीख़ से 30 दिन के भीतर दी जा सकती है। | बुकिंग राशि ऑनलाइन सिर्फ़ मूव-इन तारीख से 30 दिन के भीतर दी जा सकती है। | one spelling per word |
| `error.booking_not_payable` | hi | यह बुकिंग अभी नहीं दी जा सकती: बेड अब आपके लिए रुका नहीं है। | इस बुकिंग का भुगतान अब नहीं हो सकता: बेड अब आपके लिए रोका हुआ नहीं है। | mistranslation: booking 'given' instead of paid |
| `error.refund_exists` | hi | इस भुगतान का रिफ़ंड पहले से है। | इस भुगतान का रिफंड पहले से है। | one spelling per word |
| `error.refund_amount_invalid` | hi | रिफ़ंड पूरी राशि का या डिपॉज़िट के एक हिस्से का होता है, और दी गई राशि से ज़्यादा कभी नहीं। | रिफंड पूरी राशि का या डिपॉज़िट के एक हिस्से का होता है, और दी गई राशि से ज़्यादा कभी नहीं। | one spelling per word |
| `review.livingFor` | hi | यहाँ {months} महीने से रह रहे हैं | यहां {months} महीने से रह रहे हैं | one spelling per word |
| `review.livingFor.one` | hi | यहाँ 1 महीने से रह रहे हैं | यहां 1 महीने से रह रहे हैं | one spelling per word |
| `review.none` | hi | अभी कोई रिव्यू नहीं। सिर्फ़ यहाँ सच में रहे निवासी ही रिव्यू दे सकते हैं। | अभी कोई रिव्यू नहीं। सिर्फ़ यहां सच में रहे निवासी ही रिव्यू दे सकते हैं। | one spelling per word |
| `review.noStays` | hi | NivasGo पर किसी जगह 30 दिन रहने के बाद आप यहाँ उसका रिव्यू दे सकते हैं। | NivasGo पर किसी जगह 30 दिन रहने के बाद आप यहां उसका रिव्यू दे सकते हैं। | one spelling per word |
| `admin.reviews` | hi | जाँचने के रिव्यू | जाँच के लिए रिव्यू | ungrammatical 'जाँचने के' |
| `admin.nothingHere` | hi | अभी यहाँ कुछ नहीं। | अभी यहां कुछ नहीं। | one spelling per word |
| `admin.ov.documents` | hi | सत्यापित करने के दस्तावेज़ | सत्यापन के लिए दस्तावेज़ | ungrammatical 'सत्यापित करने के' |
| `admin.ov.photos` | hi | जाँचने की फ़ोटो | जाँच के लिए फ़ोटो | ungrammatical 'जाँचने की' |
| `admin.ov.reviews` | hi | जाँचने के रिव्यू | जाँच के लिए रिव्यू | ungrammatical 'जाँचने के' |
| `admin.ov.refunds` | hi | अनिपटे रिफ़ंड | अनिपटे रिफंड | one spelling per word |
| `admin.ver.validUntil` | hi | वैध है | कब तक वैध | 'वैध है' means 'is valid', not 'valid until' |
| `admin.ver.checkHint` | hi | सत्यापित करने से पहले नंबर, तारीख़ें और पता दस्तावेज़ से मिलाएँ। | सत्यापित करने से पहले नंबर, तारीखें और पता दस्तावेज़ से मिलाएँ। | one spelling per word |
| `admin.bk.refunds` | hi | देर से UPI रिफ़ंड | समय पर न लौटाए गए UPI रिफंड | 'देर से UPI रिफ़ंड' does not mean overdue refunds; one spelling |
| `admin.bk.refund.refunded` | hi | रिफ़ंड {ref} दर्ज हुआ | रिफंड {ref} दर्ज हुआ | one spelling per word |
| `admin.bk.refund.notRefunded` | hi | रिफ़ंड अभी दर्ज नहीं हुआ | रिफंड अभी दर्ज नहीं हुआ | one spelling per word |
| `admin.fin.refundsOpen` | hi | खुले रिफ़ंड · जाँचने के प्रयास | खुले रिफंड · जाँचने के प्रयास | one spelling per word |
| `admin.fin.refundsFailed` | hi | विफल रिफ़ंड | विफल रिफंड | one spelling per word |
| `admin.fin.refundsStuckAlert` | hi | {count} रिफ़ंड माँगने के 30 दिन बाद भी प्रोसेस हो रहे हैं। मिलान (reconcile) अब इन्हें नहीं जाँचता: हर एक को गेटवे से जाँचें। | {count} रिफंड माँगने के 30 दिन बाद भी प्रोसेस हो रहे हैं। मिलान अब इन्हें नहीं जाँचता: हर एक को गेटवे से जाँचें। | untranslated English 'reconcile'; one spelling |
| `admin.fin.refund` | hi | रिफ़ंड | रिफंड | one spelling per word |
| `admin.fin.refundFull` | hi | पूरा रिफ़ंड करें | पूरा रिफंड करें | one spelling per word |
| `admin.usr.phone` | hi | फ़ोन नंबर (10 अंक) | मोबाइल नंबर (10 अंक) या ईमेल | dropped 'or email' |
| `admin.usr.lookupHelp` | hi | सिर्फ़ सटीक नंबर। हर खोज दर्ज होती है। | सिर्फ़ सटीक नंबर या ईमेल। हर खोज दर्ज होती है। | dropped 'or email' |
| `admin.usr.none` | hi | इस नंबर का कोई खाता नहीं। | इस नंबर या ईमेल वाला कोई खाता नहीं। | dropped 'or email' |
| `admin.usr.counts` | hi | {bookings} बुकिंग · {reviews} रिव्यू · {sessions} साइन-इन डिवाइस | {bookings} बुकिंग · {reviews} रिव्यू · {sessions} लॉग इन डिवाइस | one wording for log in (not "sign in") |
| `admin.bk.paidNeedsFinance` | hi | बुकिंग राशि दी जा चुकी है, इसलिए रद्द करने का मतलब रिफ़ंड है: वित्त या एडमिन इसे करता है। | बुकिंग राशि दी जा चुकी है, इसलिए रद्द करने का मतलब रिफंड है: वित्त या एडमिन इसे करता है। | one spelling per word |
| `admin.usr.overdue` | hi | देर से | देर हो चुकी | 'देर से' means late, not Overdue status |
| `admin.usr.blocker.active_role` | hi | उनके पास अभी मालिक या स्टाफ़ की भूमिका है | उनके पास अभी मालिक या स्टाफ की भूमिका है | one spelling per word |
| `error.test_send_unavailable` | hi | इस चैनल पर अभी टेस्ट नहीं भेजा जा सकता (ईमेल जोड़ें या ऐप में साइन इन करें)। | इस चैनल पर अभी टेस्ट नहीं भेजा जा सकता (ईमेल जोड़ें या ऐप में लॉग इन करें)। | one wording for log in (not "sign in") |
| `auth.choose.tenantText` | hi | बेड खोजें, विज़िट शेड्यूल करें और बुकिंग का अनुरोध करें। | बेड खोजें, विज़िट शेड्यूल करें और बुक करने का अनुरोध करें। | glossary: Request to book |
| `auth.choose.ownerText` | hi | अपनी प्रॉपर्टी जोड़ें और बेड, रहने वाले और किराया संभालें। | अपनी प्रॉपर्टी जोड़ें और बेड, निवासी और किराया संभालें। | Resident = निवासी |
| `error.link_invalid` | hi | यह लिंक एक्सपायर हो गया है या पहले ही इस्तेमाल हो चुका है। नया कोड मंगवाएं। | यह लिंक समाप्त हो गया है या पहले ही इस्तेमाल हो चुका है। नया लिंक मंगवाएं। | said 'new code' for a link; English 'एक्सपायर' |
| `sent.book.step3` | hi | {date} को मूव-इन करें: प्रॉपर्टी पर ID जांच और सहमति। | {date} को मूव-इन करें: प्रॉपर्टी पर ID जाँच और सहमति। | one spelling per word |
| `verify.text` | hi | {email} पर भेजा गया लिंक खोलें। तब तक आप देख सकते हैं, पर विज़िट शेड्यूल करें या बुक करने का अनुरोध करें नहीं कर सकते। | {email} पर भेजा गया लिंक खोलें। तब तक आप देख सकते हैं, पर विज़िट शेड्यूल या बुक करने का अनुरोध नहीं कर सकते। | garbled sentence |
| `error.queue_too_old` | hi | 6 दिन से ज़्यादा पहले सेव हुआ था, इसलिए नहीं भेजा गया। जांचकर दोबारा करें। | 6 दिन से ज़्यादा पहले सेव हुआ था, इसलिए नहीं भेजा गया। जाँचकर दोबारा करें। | one spelling per word |
| `error.authority_email_not_government` | hi | अधिकारी का सरकारी डोमेन (gov.in या nic.in) वाला सत्यापित ईमेल ज़रूरी है। वे पहले साइन इन करके उसे अपने खाते में जोड़ें। | अधिकारी का सरकारी डोमेन (gov.in या nic.in) वाला सत्यापित ईमेल ज़रूरी है। वे पहले लॉग इन करके उसे अपने खाते में जोड़ें। | one wording for log in (not "sign in") |
| `authp.statCctv` | hi | CCTV बंद / देर से जांच | CCTV बंद / जाँच बाकी | 'देर से जांच' does not mean check overdue; one spelling |
| `authp.statFireNoc` | hi | फ़ायर NOC नहीं या एक्सपायर | फ़ायर NOC नहीं या समाप्त | transliterated English 'एक्सपायर' |
| `authp.complianceTitle` | hi | आपके ज़ोन में हॉस्टल अनुपालन | आपके ज़ोन में हॉस्टल का नियम-पालन | Compliance named नियम-पालन elsewhere |
| `authp.colCctv` | hi | CCTV जांच | CCTV जाँच | one spelling per word |
| `authp.doc.expired` | hi | एक्सपायर | समाप्त | transliterated English 'एक्सपायर' |
| `authp.doc.expiring` | hi | जल्द एक्सपायर | जल्द समाप्त | transliterated English 'एक्सपायर' |
| `authp.cctvNever` | hi | कभी जांच नहीं हुई | कभी जाँच नहीं हुई | one spelling per word |
| `authp.cctvOverdue` | hi | जांच बाकी (7 दिन) | जाँच बाकी (7 दिन) | one spelling per word |
| `authp.purpose.investigation` | hi | चालू जांच | चालू जाँच | one spelling per word |
| `authp.hours.one` | hi | 1 घंटे | 1 घंटा | singular: 1 घंटा |
| `authp.status.expired` | hi | {when} को एक्सपायर | {when} को समाप्त | transliterated English 'एक्सपायर' |
| `authp.queueHelp` | hi | NivasGo के दो अलग अधिकारियों को मंज़ूरी देनी होगी; अनुरोध करने वाला अधिकारी कभी मंज़ूर नहीं कर सकता। कानूनी संदर्भ को संगठन से और दायरे को उद्देश्य से मिलाकर जांचें। | NivasGo के दो अलग अधिकारियों को मंज़ूरी देनी होगी; अनुरोध करने वाला अधिकारी कभी मंज़ूर नहीं कर सकता। कानूनी संदर्भ को संगठन से और दायरे को उद्देश्य से मिलाकर जाँचें। | one spelling per word |
| `authp.approveNote` | hi | नोट (वैकल्पिक): आपने क्या जांचा | नोट (वैकल्पिक): आपने क्या जाँचा | one spelling per word |
| `authp.purposeFields` | hi | सुरक्षा निरीक्षण में केवल नाम, कमरे, बेड, मूव-इन की तारीखें और पुलिस सत्यापन दिखते हैं। गुमशुदा व्यक्ति और जांच के अनुरोधों में फ़ोन, ID, पता, काम और आपातकालीन संपर्क भी दिखते हैं। | सुरक्षा निरीक्षण में केवल नाम, कमरे, बेड, मूव-इन की तारीखें और पुलिस सत्यापन दिखते हैं। गुमशुदा व्यक्ति और जाँच के अनुरोधों में फ़ोन, ID, पता, काम और आपातकालीन संपर्क भी दिखते हैं। | one spelling per word |
| `authp.officerHelp` | hi | अधिकारी पहले इसी मोबाइल से NivasGo में साइन इन करके आधिकारिक ईमेल (gov.in या nic.in) सत्यापित करते हैं। अधिकारी जोड़ने पर बाकी सभी एडमिन को ईमेल जाता है। | अधिकारी पहले इसी मोबाइल से NivasGo में लॉग इन करके आधिकारिक ईमेल (gov.in या nic.in) सत्यापित करते हैं। अधिकारी जोड़ने पर बाकी सभी एडमिन को ईमेल जाता है। | one wording for log in (not "sign in") |
| `app.cctv.last` | hi | पिछली जांच {date}: {total} में से {working} कैमरे चालू | पिछली जाँच {date}: {total} में से {working} कैमरे चालू | one spelling per word |
| `app.cctv.save` | hi | CCTV जांच सेव करें | CCTV जाँच सेव करें | one spelling per word |
| `app.cctv.saved` | hi | CCTV जांच सेव हो गई। | CCTV जाँच सेव हो गई। | one spelling per word |
| `tp.expired` | hi | बिना फ़ैसले के एक्सपायर | बिना फ़ैसले के समाप्त | transliterated English 'एक्सपायर' |
| `tp.exportsCompliance` | hi | अनुपालन एक्सपोर्ट (निवासी डेटा नहीं) | नियम-पालन एक्सपोर्ट (निवासी डेटा नहीं) | Compliance named नियम-पालन elsewhere |
| `admin.pr.check` | hi | कीमत जांच | कीमत जाँच | one spelling per word |
| `admin.pr.activateHelp` | hi | चालू नियम बदले नहीं जा सकते, केवल खत्म किए जा सकते हैं। पहले क्या बदलेगा देखें। | चालू नियम बदले नहीं जा सकते, केवल खत्म किए जा सकते हैं। पहले “क्या बदलेगा” देखें। | quote section name so sentence reads |
| `admin.pr.checkWith` | hi | इस नियम के साथ कीमत जांच | इस नियम के साथ कीमत जाँच | one spelling per word |
| `admin.pr.run` | hi | कीमत जांचें | कीमत जाँचें | one spelling per word |
| `billing.grace` | hi | भुगतान देय। {plan} रखने के लिए {date} तक भुगतान करें। उसके बाद आप {fallback} प्लान पर चले जाएंगे। आपकी लिस्टिंग चालू रहेगी और आपके निवासियों का डेटा आपके पास रहेगा। | भुगतान बाकी। {plan} रखने के लिए {date} तक भुगतान करें। उसके बाद आप {fallback} प्लान पर चले जाएंगे। आपकी लिस्टिंग चालू रहेगी और आपके निवासियों का डेटा आपके पास रहेगा। | glossary: Payment due = भुगतान बाकी |
| `billing.autopay.off` | hi | मैं हर बिल खुद चुकाऊंगा | हर बिल का भुगतान मैं खुद करूँ | gender-neutral |
| `error.billing_invoice_due` | hi | प्लान बदलने से पहले देय बिल चुकाएं। | प्लान बदलने से पहले बाकी बिल चुकाएं। | glossary: due = बाकी |
| `billing.voidWhy` | hi | छूट अवधि में भुगतान नहीं हुआ, इसलिए यह बिल रद्द हो गया और आप {plan} प्लान पर चले गए। | मोहलत की अवधि में भुगतान नहीं हुआ, इसलिए यह बिल रद्द हो गया और आप {plan} प्लान पर चले गए। | 'छूट अवधि' reads as discount period |
| `admin.pr.hypoHelp` | hi | अभी मौजूद न होने वाला मालिक, एक जगह के साथ। जांच की तारीख के हिसाब से चालू नियम इस्तेमाल होते हैं। | ऐसा मालिक जो अभी मौजूद नहीं है, एक जगह के साथ। जाँच की तारीख के हिसाब से चालू नियम इस्तेमाल होते हैं। | unnatural construction; one spelling |
| `billing.feature.rent_reminders` | hi | WhatsApp और SMS से बाकी किराए की याद | WhatsApp और SMS से बकाया किराए के रिमाइंडर | glossary: Pending rent = बकाया किराया |
| `billing.feature.compliance` | hi | पुलिस रजिस्टर और अनुपालन कागज़ात | पुलिस रजिस्टर और नियम-पालन कागज़ात | Compliance named नियम-पालन elsewhere |
| `tasks.staffNote` | hi | आपको आपको सौंपे गए काम दिखते हैं। | आपको वही काम दिखते हैं जो आपको सौंपे गए हैं। | doubled 'आपको आपको' |
| `tasks.summary` | hi | {today} आज करने हैं · {overdue} देर से | {today} आज करने हैं · {overdue} की तारीख निकली | 'देर से' does not mean overdue |
| `tasks.title.fire_extinguisher` | hi | फ़ायर एक्सटिंग्विशर की जांच | फ़ायर एक्सटिंग्विशर की जाँच | one spelling per word |
| `tasks.title.rent_overdue` | hi | देर से चल रहा किराया वसूलें | पिछला बकाया किराया वसूलें | 'देर से चल रहा किराया' is unnatural |
| `tasks.reason.licence_expiring` | hi | {document} {date} को एक्सपायर होगा। | {document} {date} को समाप्त होगा। | transliterated English 'एक्सपायर' |
| `tasks.reason.licence_expired` | hi | {document} {date} को एक्सपायर हो चुका। | {document} {date} को समाप्त हो चुका। | transliterated English 'एक्सपायर' |
| `book.balanceAfter` | hi | बाद में {account}: {amount} | इसके बाद {account}: {amount} | 'बाद में' means later, not balance after |
| `claims.status.rejected` | hi | अस्वीकार | अस्वीकृत | status needs adjective, not noun |
| `claims.rejectedWhy` | hi | अस्वीकार: {reason} | अस्वीकृत: {reason} | status needs adjective, not noun |
| `claims.rejectedDone` | hi | अस्वीकार हो गया। उन्हें आपका कारण दिखेगा। | अस्वीकार कर दिया गया। उन्हें आपका कारण दिखेगा। | ungrammatical 'अस्वीकार हो गया' |
| `cp.staffNote` | hi | आपको आपको सौंपी गई शिकायतें दिखती हैं। | आपको वही शिकायतें दिखती हैं जो आपको सौंपी गई हैं। | doubled 'आपको आपको' |
| `money.spentMore` | hi | अब तक मिले से ज़्यादा खर्च हुआ | अब तक आमदनी से ज़्यादा खर्च हुआ | ungrammatical 'मिले से ज़्यादा' |
| `book.spentMore` | hi | मिले से ज़्यादा खर्च हुआ | आमदनी से ज़्यादा खर्च हुआ | ungrammatical 'मिले से ज़्यादा' |
| `uo.nyn.title` | hi | {name} का कहना है कि {what} के लिए {amount} की राशि चुका दी | {name} का कहना है कि उन्होंने {what} के {amount} चुका दिए हैं | unnatural, subject missing |
| `uo.nyn.check` | hi | जांचें और पुष्टि करें। | जाँचें और पुष्टि करें। | one spelling per word |
| `uo.done.late` | hi | {ref} मिल गया, पर बेड की रोक खत्म हो चुकी थी, इसलिए बुकिंग पक्की नहीं हुई। इसे फिर स्वीकार करें या मिला, कोई बुकिंग रोकी नहीं में रिफंड दर्ज करें। | {ref} मिल गया, पर बेड की रोक खत्म हो चुकी थी, इसलिए बुकिंग पक्की नहीं हुई। इसे फिर स्वीकार करें या “मिला, कोई बुकिंग रोकी नहीं” में रिफंड दर्ज करें। | section name unquoted, garbled |
| `uo.refund.why.booking_cancelled` | hi | बुकिंग रद्द हो गई, इसलिए बुकिंग राशि आपके UPI ऐप से लौटाई जाती है | बुकिंग रद्द हो गई, इसलिए बुकिंग राशि आपको UPI से लौटाई जाती है | the owner sends the money back by UPI; "sent back to your UPI app" read oddly |
| `uo.refund.why.no_bed_held` | hi | इस भुगतान के लिए कोई बेड नहीं रोका गया, इसलिए इसे आपके UPI ऐप से लौटाया जाता है | इस भुगतान के लिए कोई बेड नहीं रोका गया, इसलिए यह आपको UPI से लौटाया जाता है | the owner sends the money back by UPI; "sent back to your UPI app" read oddly |
| `uo.ps.checkedOn` | hi | NivasGo ने जांचा, {date} | NivasGo ने जाँचा, {date} | one spelling per word |
| `uo.ps.waiting` | hi | NivasGo की जांच का इंतज़ार | NivasGo की जाँच का इंतज़ार | one spelling per word |
| `uo.ps.hours.one` | hi | 1 घंटे | 1 घंटा | singular: 1 घंटा |
| `uo.reason.upi_waiting_check` | hi | NivasGo की आपके UPI ID की जांच का इंतज़ार | NivasGo की आपके UPI ID की जाँच का इंतज़ार | one spelling per word |
| `uo.reason.upi_new_owner` | hi | 3 मूव-इन या NivasGo की पहली UPI ID जांच के 60 दिन बाद शुरू होगा | 3 मूव-इन या NivasGo की पहली UPI ID जाँच के 60 दिन बाद शुरू होगा | one spelling per word |
| `uo.add.s3` | hi | NivasGo जांच | NivasGo जाँच | one spelling per word |
| `uo.add.waitTitle` | hi | NivasGo की जांच का इंतज़ार | NivasGo की जाँच का इंतज़ार | one spelling per word |
| `uo.add.waitText` | hi | हम जांचते हैं कि {name} आपके KYC दस्तावेज़ों से मेल खाता है, और पूरा होने पर आपको बताते हैं। | हम जाँचते हैं कि {name} आपके KYC दस्तावेज़ों से मेल खाता है, और पूरा होने पर आपको बताते हैं। | one spelling per word |
| `admin.upi.replaces` | hi | जांचे गए UPI नाम की जगह लेता है: {name} | जाँचे गए UPI नाम की जगह लेता है: {name} | one spelling per word |
| `admin.upi.earlyHelp` | hi | नया मालिक 3 मूव-इन या पहली UPI ID जांच के 60 दिन बाद UPI से बुकिंग राशि ले सकता है। इसे यहां पहले अनुमति दें। | नया मालिक 3 मूव-इन या पहली UPI ID जाँच के 60 दिन बाद UPI से बुकिंग राशि ले सकता है। इसे यहां पहले अनुमति दें। | one spelling per word |
| `admin.op.approveHelp` | hi | केवल {who} के अलावा कोई एडमिन मंज़ूर कर सकता है। मंज़ूरी, रद्द करना और मालिक की पुष्टि ऑडिट लॉग में दर्ज होती हैं। | {who} के अलावा कोई दूसरा एडमिन ही मंज़ूर कर सकता है। मंज़ूरी, रद्द करना और मालिक की पुष्टि ऑडिट लॉग में दर्ज होती हैं। | 'केवल ... के अलावा' is contradictory |
| `admin.op.track` | hi | UPI ID जांचे जाने के बाद 3 में से {moveIns} मूव-इन · 60 में से {days} दिन | UPI ID जाँचे जाने के बाद 3 में से {moveIns} मूव-इन · 60 में से {days} दिन | one spelling per word |
| `admin.ctl.checkQ` | hi | कोई ऑपरेटर और भुगतान का प्रकार जांचें | कोई ऑपरेटर और भुगतान का प्रकार जाँचें | one spelling per word |
| `admin.ctl.checkGo` | hi | जांचें | जाँचें | one spelling per word |
| `admin.bk.refund.clearText` | hi | मालिक और किराएदार से जांचने के बाद निपटाएं कि बुकिंग राशि लौट गई। | मालिक और किरायेदार से जाँचने के बाद निपटाएं कि बुकिंग राशि लौट गई। | किराएदार/किरायेदार consistency; one spelling |
| `admin.bk.refund.clearRecords` | hi | मालिक और किराएदार से जांचने के बाद निपटाएं कि बुकिंग राशि लौट गई। मालिक ने यह रिफंड दर्ज नहीं किया था, इसलिए निपटाने पर यह दर्ज होता है (RF-, NivasGo सहायता द्वारा दर्ज) और किराएदार को बताया जाता है। | मालिक और किरायेदार से जाँचने के बाद निपटाएं कि बुकिंग राशि लौट गई। मालिक ने यह रिफंड दर्ज नहीं किया था, इसलिए निपटाने पर यह दर्ज होता है (RF-, NivasGo सहायता द्वारा दर्ज) और किरायेदार को बताया जाता है। | किराएदार/किरायेदार consistency; one spelling |
| `pe.warn.badge` | hi | जांचें | जाँचें | one spelling per word |
| `pe.fit.title` | hi | हमने आपकी फ़ोटो को नए आकार में बिठाया है। कट देखें। | हमने आपकी फ़ोटो को नए आकार में बिठाया है। क्रॉप जाँचें। | 'कट देखें' is garbled; app tab says क्रॉप; one spelling |
| `pe.fit.cta` | hi | कट देखें | क्रॉप जाँचें | 'कट देखें' is garbled; one spelling |
| `pe.check.title` | hi | कट देखें | क्रॉप जाँचें | 'कट देखें' is garbled; one spelling |
| `pe.check.help` | hi | {n} फ़ोटो 4:3 में काटी गईं। ठीक है दबाएं, या कट खिसकाने के लिए सुधारें। | {n} फ़ोटो 4:3 में काटी गईं। ठीक है दबाएं, या क्रॉप खिसकाने के लिए सुधारें। | 'कट' is unnatural for crop |
| `pe.check.progress` | hi | {n} में से {done} जांची गईं | {n} में से {done} जाँची गईं | one spelling per word |
| `pe.check.done` | hi | जांची गई | जाँची गई | one spelling per word |
| `pe.check.empty` | hi | आपकी सभी फ़ोटो जांची जा चुकी हैं। | आपकी सभी फ़ोटो जाँची जा चुकी हैं। | one spelling per word |
| `pe.app.photosHelp` | hi | फ़ोटो जोड़ें, हर एक का कट और रोशनी बदलें, और कट जांचें। | फ़ोटो जोड़ें, हर एक का क्रॉप और रोशनी बदलें, और क्रॉप जाँचें। | 'कट' is unnatural for crop; one spelling |
| `error.upi_check_not_found` | hi | यह UPI ID जांच नहीं मिली। | यह UPI ID जाँच नहीं मिली। | one spelling per word |
| `error.upi_check_wrong_state` | hi | यह UPI ID पहले ही जांचा या बदला जा चुका है। | यह UPI ID पहले ही जाँचा या बदला जा चुका है। | one spelling per word |
| `error.upi_check_own` | hi | यह UPI ID आपने जोड़ा था, इसलिए इसे कोई और जांचेगा। | यह UPI ID आपने जोड़ा था, इसलिए इसे कोई और जाँचेगा। | one spelling per word |
| `upay.reason.upi_waiting_check` | hi | NivasGo अभी मालिक का UPI ID जांच रहा है। | NivasGo अभी मालिक का UPI ID जाँच रहा है। | one spelling per word |
| `upay.shouldShow` | hi | आपके UPI ऐप में यह {name} के रूप में दिखना चाहिए। कोई और नाम? भुगतान न करें: समस्या बताएं का इस्तेमाल करें। | आपके UPI ऐप में यह {name} के रूप में दिखना चाहिए। कोई और नाम? भुगतान न करें: “समस्या बताएं” का इस्तेमाल करें। | quote button name so sentence reads |
| `invite.help.team` | hi | {name} यह लिंक खोलते हैं या QR कोड स्कैन करते हैं, फिर ईमेल और पासवर्ड से साइन अप करते हैं। उन्हें आपकी प्रॉपर्टी की {role} पहुंच मिलेगी। | {name} यह लिंक खोलते हैं या QR कोड स्कैन करते हैं, फिर ईमेल और पासवर्ड से साइन अप करते हैं। उन्हें {role} के रूप में आपकी प्रॉपर्टी तक पहुंच मिलेगी। | garbled '{role} पहुंच' |
| `invite.expired` | hi | इन्वाइट एक्सपायर हो गया। नया लिंक बनाएं। | इन्वाइट समाप्त हो गया। नया लिंक बनाएं। | transliterated English 'एक्सपायर' |
| `invite.page.goneBody` | hi | हो सकता है यह इस्तेमाल हो चुका हो, नए लिंक से बदल दिया गया हो या एक्सपायर हो गया हो। प्रॉपर्टी मालिक से नया लिंक मांगें। | हो सकता है यह इस्तेमाल हो चुका हो, नए लिंक से बदल दिया गया हो या समाप्त हो गया हो। प्रॉपर्टी मालिक से नया लिंक मांगें। | transliterated English 'एक्सपायर' |
| `error.invite_not_found` | hi | यह इन्वाइट लिंक काम नहीं करता: यह इस्तेमाल हो चुका, बदल दिया गया या एक्सपायर हो गया है। मालिक से नया मांगें। | यह इन्वाइट लिंक काम नहीं करता: यह इस्तेमाल हो चुका, बदल दिया गया या समाप्त हो गया है। मालिक से नया मांगें। | transliterated English 'एक्सपायर' |
| `error.invite_resident_taken` | hi | इस निवासी का विवरण किसी दूसरे खाते के पास पहले से है। मालिक से मदद मांगें। | इस निवासी का विवरण पहले से किसी दूसरे खाते से जुड़ा है। मालिक से मदद मांगें। | unnatural 'खाते के पास है' |
| `login.welcomeText` | hi | अपनी बुकिंग, विज़िट और भुगतान देखने के लिए लॉग इन करें। प्रॉपर्टी मालिक और स्टाफ़ भी यही लॉग इन इस्तेमाल करते हैं। | अपनी बुकिंग, विज़िट और भुगतान देखने के लिए लॉग इन करें। प्रॉपर्टी मालिक और स्टाफ भी यही लॉग इन इस्तेमाल करते हैं। | one spelling per word |
| `login.welcomeShort` | hi | किराएदार, मालिक और स्टाफ़ यहाँ लॉग इन करें | किरायेदार, मालिक और स्टाफ यहां लॉग इन करें | किराएदार/किरायेदार consistency; one spelling |
| `signup.panel.tenants` | hi | किराएदार | किरायेदार | किराएदार/किरायेदार consistency |
| `signup.panel.ownersText` | hi | बेड, निवासी, किराया और स्टाफ़ एक जगह। आगे हम आपकी प्रॉपर्टी का नाम पूछेंगे। | बेड, निवासी, किराया और स्टाफ एक जगह। आगे हम आपकी प्रॉपर्टी का नाम पूछेंगे। | one spelling per word |
| `admin.login.notice` | hi | यहाँ की हर कार्रवाई गतिविधि लॉग में दर्ज होती है। | यहां की हर कार्रवाई गतिविधि लॉग में दर्ज होती है। | one spelling per word |

## Notification templates (email, push, WhatsApp)

| Key | Language | Before | After | Why |
| --- | --- | --- | --- | --- |
| `account.login_cooldown/email_ses` | te | ఖాతాకు 5 సార్లు తప్పు పాస్‌వర్డ్ వచ్చింది | ఖాతాకు 5 సార్లు తప్పు పాస్‌వర్డ్ నమోదైంది | unnatural: a password does not 'arrive' |
| `payment_account.confirm_link/email_ses` | te | మీరు ఊహించలేదా? | ఇది మీరు ఊహించలేదా? | question had no object |
| `availability.out_of_date/whatsapp` | te | త్వరలో లిస్టింగ్ సెర్చ్ నుండి | త్వరలో మీ లిస్టింగ్ సెర్చ్ నుండి | 'listing search' read as one phrase |
| `availability.hidden/whatsapp` | te | అందుకే లిస్టింగ్ సెర్చ్ ఫలితాల్లో | అందుకే మీ లిస్టింగ్ సెర్చ్ ఫలితాల్లో | 'listing search results' read as one phrase |
| `visit.requested/email_ses` | te | {name} {property} చూడాలనుకుంటున్నారు. | {property}ను {name} చూడాలనుకుంటున్నారు. | two names ran together; missing object marker |
| `listing.suspended/email_ses (subject)` | te | "జాబితా శోధనలో దాచబడింది" | "లిస్టింగ్ శోధనలో దాచబడింది" | reads as 'hidden in list search' |
| `listing.suspended/push_expo` | te | ఒక జాబితా శోధనలో దాచబడింది | ఒక లిస్టింగ్ శోధనలో దాచబడింది | reads as 'hidden in a list search' |
| `authority.access_notice/push_expo` | te | మీకు ఒక ముఖ్యమైన సూచన ఉంది | మీకు ఒక ముఖ్యమైన నోటీసు ఉంది | mistranslation: 'సూచన' is a suggestion, not a notice |
| `upi.payment_claimed/push_expo` | te | UPI ద్వారా చెల్లించినట్లు ఒకరు చెప్పారు | మీకు UPI ద్వారా చెల్లించినట్లు ఒకరు చెప్పారు | lost 'paid you' |
| `upi.not_received/push_expo` | te | మీ ఒక UPI చెల్లింపు అందలేదు | మీ UPI చెల్లింపు ఒకటి అందలేదు | unnatural word order |
| `admin.authority_officer_added/email_ses` | te | {by} {org} కోసం {officer} కు అధికార పోర్టల్ యాక్సెస్ ఇచ్చారు | {org} కోసం {officer}కు అధికార పోర్టల్ యాక్సెస్‌ను {by} ఇచ్చారు | two names ran together |
| `admin.authority_officer_added/email_ses (subject)` | te | అధికార అధికారి చేర్చబడ్డారు | అధికార సంస్థ అధికారి చేర్చబడ్డారు | repeated word 'authority officer' |
| `admin.malware_found/email_ses` | te | అప్‌లోడ్ {upload} ను ({purpose}, {signature}) క్వారంటైన్ | అప్‌లోడ్ {upload} ({purpose}, {signature})ను క్వారంటైన్ | case marker placed before the details |
| `admin.support_flood/email_ses` | te | Contact us ద్వారా | “మమ్మల్ని సంప్రదించండి” ద్వారా | English inside Telugu |
| `admin.support_flood/email_ses` | te | స్పామ్ కోసం "<br>               "Support క్యూ చూడండి | స్పామ్ కోసం "<br>               "సహాయ క్యూ చూడండి | English inside Telugu |
| `admin.support_flood/email_ses (subject)` | te | చాలా Contact us సందేశాలు | “మమ్మల్ని సంప్రదించండి” నుండి చాలా సందేశాలు | English inside Telugu |
| `billing.price_increase/email_ses` | te | {date}న మీ బిల్లు నుండి | {date} నాటి మీ బిల్లు నుండి | said 'from your bill' on a date ungrammatically |
| `complaint.raised/email_ses` | te | {property}లో రూమ్ {room} నుండి | {property}లో గది {room} నుండి | inconsistent word for room (గది elsewhere) |
| `payment.refund/email_ses` | hi | आपने जो {amount} दिए थे, वह जिस खाते से आपने भुगतान किया उसी में वापस किए जा रहे हैं। | आपने जो {amount} का भुगतान किया था, वह राशि उसी खाते में वापस की जा रही है जिससे भुगतान हुआ था। | broken agreement |
| `payment.chargeback/email_ses` | hi | बिना जवाब का विवाद हार जाते हैं। | जिस विवाद का जवाब न दिया जाए, वह आप हार जाते हैं। | ungrammatical |
| `upi.added/email_ses` | hi | {scope} को भुगतान के लिए | {scope} के भुगतान के लिए | wrong postposition |
| `upi.payment_claimed/email_ses` | hi | NivasGo में मिला या नहीं मिला दबाएं | NivasGo में 'मिला' या 'नहीं मिला' दबाएं | button names unmarked, sentence unclear |
| `upi.refund_due/email_ses` | hi | NivasGo में रिफ़ंड दर्ज करें दबाएं | NivasGo में 'रिफ़ंड दर्ज करें' दबाएं | button name unmarked |
| `upi.refund_escalated/email_ses` | hi | आपके {amount} ({ref}) लौटाने को दर्ज नहीं किया है | आपके {amount} ({ref}) लौटाने की जानकारी दर्ज नहीं की है | ungrammatical |
| `upi.refund_escalated_owner/email_ses` | hi | सहायता के इसे मंज़ूर करने तक | सहायता के इसे निपटाने तक | mistranslation of 'clears it' |
| `upi.problem_resolved/email_ses` | hi | {ref} की बताई समस्या पर | {ref} के बारे में आपकी बताई समस्या पर | unclear who reported what |
| `upi.problem_resolved/push_expo` | hi | आपके UPI भुगतान की बताई समस्या | UPI भुगतान के बारे में आपकी बताई समस्या | unnatural |
| `payment_account.change_requested/email_ses` | hi | यह तभी बदलेगा जब आप भुगतान सेटिंग में कोड से इसकी पुष्टि करें, या NivasGo का दूसरा एडमिन इसे मंज़ूर करे। | यह तभी बदलेगा जब आप भुगतान सेटिंग में इसकी पुष्टि करेंगे, या NivasGo का दूसरा एडमिन इसे मंज़ूर करेगा। | added 'with a code' (not in English); tense |
| `billing.free_ending/email_ses` | hi | बदलें या बनाए रखें | प्लान बदलें या जारी रखें | unnatural, no object |
| `admin.malware_found/email_ses` | hi | action upload.quarantined | कार्रवाई upload.quarantined | English word inside Hindi |

## SMS suggestions (not applied: the text is registered with DLT)

| Key | Language | Before | After | Why |
| --- | --- | --- | --- | --- |
| `payment_account.change_requested/sms_dlt` | te | మీకు తెలియదా? | ఇది మీరు కాదా? | 'Not you?' translated as 'Don't you know?' (constant also used by WhatsApp/email) |
| `payment.refund/sms_dlt` | te | మీరు చెల్లించిన {amount} మీరు చెల్లించిన ఖాతాకు తిరిగి వస్తోంది. | మీరు చెల్లించిన {amount}, చెల్లింపు చేసిన ఖాతాకే తిరిగి వస్తోంది. | repetitive |
| `authority.access_notice/sms_dlt` | te | {reference} అభ్యర్థన కింద {org} {property} నివాసితుల వివరాలు చూసింది. | {reference} అభ్యర్థన కింద {property} నివాసితుల వివరాలను {org} చూసింది. | two names run together |
| `booking.expired/sms_dlt` | te | {property} బుకింగ్ అభ్యర్థన పూర్తికాకముందే | {property}కు మీ బుకింగ్ అభ్యర్థన పూర్తికాకముందే | 'your' missing |
| `upi.refund_due/sms_dlt` | en | ({ref}), {days} days now. | ({ref}). It has been {days} days. | clipped phrase |
| `resident.consent_code/sms_dlt` | en | The PG and NivasGo keep ... only to the PG staff | The property and NivasGo keep ... only to the property staff | wording table: PG only as a type name |
| `resident.consent_code/sms_dlt` | te | PG మరియు NivasGo ... PG సిబ్బందికి | ప్రాపర్టీ మరియు NivasGo ... ప్రాపర్టీ సిబ్బందికి | wording table: PG only as a type name |

## Left as is, to decide

- `signup.terms` and `signup.privacyWord` say "Privacy notice"; the page and `auth.consent` say "Privacy Policy". This is consent wording, so it was not changed.
- `help.a.log-in.summary`, `help.a.list-your-property.summary` and `ob.loginFirst` describe signing up or logging in with a mobile code, which is only true where mobile login is switched on. Changing them changes meaning.
- Telugu mixes లిస్టింగ్ with జాబితా, and సెర్చ్ with శోధన, across many keys. One of each should be chosen with a Telugu reader.
- Hard-coded strings left in code (brand names or examples): "Razorpay Route", "Cashfree Easy Split" (apps/admin finance/OwnerSetup.tsx), "TOTP QR code" (admin TotpForms.tsx, alt text), "FIR 214/2026, PS Gachibowli, s.94 BNSS" (admin authority/requests, example), "name@nivasgo.com", "name@bank" (examples).
