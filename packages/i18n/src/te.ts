import type { MessageKey } from "./en";

/**
 * Telugu strings. Every key in en.ts must exist here (enforced by the type below).
 * Only the strings listed in `reviewedTe` come from a reviewed source (docs/design/README.md);
 * everything else is a draft that needs a native speaker. They are collected in REVIEW-te.md
 * (`pnpm --filter @nivasgo/i18n review-file`), and a test keeps that file in sync.
 */
export const te: Record<MessageKey, string> = {
  available: "ఖాళీ",
  bedsAvailable: "{count} బెడ్లు ఖాళీగా ఉన్నాయి",
  bedAvailable: "1 బెడ్ ఖాళీగా ఉంది",
  scheduleVisit: "సందర్శన షెడ్యూల్ చేయండి",
  requestToBook: "బుక్ చేయడానికి అభ్యర్థించండి",
  bookingAmount: "బుకింగ్ మొత్తం",
  paymentDue: "చెల్లించవలసిన మొత్తం",
  moveIn: "చేరిక",
  moveOut: "వెళ్లిపోవడం",
  pendingRent: "బాకీ అద్దె",
  payments: "చెల్లింపులు",
  bookingsAndVisits: "బుకింగ్‌లు & సందర్శనలు",
  resident: "నివాసి",

  "bed.available": "ఖాళీ",
  "bed.held": "బుకింగ్ కోసం ఉంచబడింది",
  "bed.occupied": "నిండింది",
  "bed.onNotice": "నోటీసులో ఉంది",
  "bed.repair": "మరమ్మతులో ఉంది",

  "visit.requested": "అభ్యర్థించారు",
  "visit.confirmed": "నిర్ధారించబడింది",
  "visit.newTimeProposed": "కొత్త సమయం సూచించారు",
  "visit.completed": "పూర్తయింది",
  "visit.declined": "తిరస్కరించారు",
  "visit.expired": "గడువు ముగిసింది",

  "booking.requested": "అభ్యర్థించారు",
  "booking.accepted": "అంగీకరించారు (బెడ్ ఉంచబడింది)",
  "booking.confirmed": "నిర్ధారించబడింది (చెల్లించారు)",
  "booking.movedIn": "చేరారు",
  "booking.movedOut": "వెళ్లిపోయారు",
  "booking.declined": "తిరస్కరించారు",
  "booking.expired": "గడువు ముగిసింది",

  updatedToday: "ఈరోజు అప్‌డేట్ చేయబడింది",
  updatedYesterday: "నిన్న అప్‌డేట్ చేయబడింది",
  updatedDaysAgo: "{days} రోజుల క్రితం అప్‌డేట్ చేయబడింది",
  verified: "✓ ధృవీకరించబడింది",
  verificationPending: "ధృవీకరణ పెండింగ్‌లో ఉంది · {reason}",
  perBedMonth: "ఒక బెడ్‌కు / నెలకు",

  "nav.home": "హోమ్",
  "nav.search": "వెతకండి",
  "nav.bookings": "బుకింగ్‌లు",
  "nav.account": "ఖాతా",
  "home.title": "హైదరాబాద్‌లో PGలు మరియు హాస్టళ్లు",
  "home.subtitle": "ఇప్పుడే ఖాళీ బెడ్లు ఉన్న ధృవీకరించిన లిస్టింగ్‌లు. బ్రోకరేజ్ లేదు.",
  "home.searchPlaceholder": "ప్రాంతం, ల్యాండ్‌మార్క్ లేదా ఆఫీస్ వెతకండి",
  search: "వెతకండి",
  listYourPg: "మీ PG ని జత చేయండి",
  login: "లాగిన్",
  "login.title": "NivasGo లో లాగిన్ అవ్వండి",
  "login.phone": "మొబైల్ నంబర్",
  "login.sendOtp": "OTP పంపండి",
  "login.notYet": "లాగిన్ ఇంకా అందుబాటులో లేదు.",
  "mode.tenant": "బెడ్ వెతకండి",
  "mode.owner": "నేను PG నడుపుతున్నాను",
  "admin.title": "NivasGo అడ్మిన్ కన్సోల్",
  "admin.signIn": "సైన్ ఇన్",
  "admin.email": "ఆఫీస్ ఇమెయిల్",
  "admin.password": "పాస్‌వర్డ్",
  "admin.loggedNotice": "ఈ కన్సోల్‌లో ప్రతి చర్య లాగ్ చేయబడుతుంది.",
  "owner.title": "యజమాని కన్సోల్",
  "api.connected": "API కనెక్ట్ అయింది",
  "api.unreachable": "API అందుబాటులో లేదు",
  "api.checking": "API ని తనిఖీ చేస్తోంది…",
  "language.switch": "భాష",
};

/** Telugu strings taken verbatim from a reviewed source (docs/design/README.md wording table). */
export const reviewedTe: ReadonlySet<MessageKey> = new Set<MessageKey>(["moveIn", "moveOut"]);
