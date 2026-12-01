/**
 * English strings. The wording table in docs/design/README.md is mandatory: use exactly these
 * words (Available, Schedule visit, Request to book, Booking amount, Move-in/Move-out,
 * Pending rent, Payments, Bookings & visits, Resident). test/i18n.test.ts bans the "Never" column.
 * Placeholders use {name}.
 */
export const en = {
  // Wording table
  available: "Available",
  bedsAvailable: "{count} beds available",
  bedAvailable: "1 bed available",
  scheduleVisit: "Schedule visit",
  requestToBook: "Request to book",
  bookingAmount: "Booking amount",
  paymentDue: "Payment due",
  moveIn: "Move-in",
  moveOut: "Move-out",
  pendingRent: "Pending rent",
  payments: "Payments",
  bookingsAndVisits: "Bookings & visits",
  resident: "Resident",

  // Bed status
  "bed.available": "Available",
  "bed.held": "Held for booking",
  "bed.occupied": "Occupied",
  "bed.onNotice": "On notice",
  "bed.repair": "Repair",

  // Visit status
  "visit.requested": "Requested",
  "visit.confirmed": "Confirmed",
  "visit.newTimeProposed": "New time proposed",
  "visit.completed": "Completed",
  "visit.declined": "Declined",
  "visit.expired": "Expired",

  // Booking status
  "booking.requested": "Requested",
  "booking.accepted": "Accepted (bed held)",
  "booking.confirmed": "Confirmed (paid)",
  "booking.movedIn": "Moved in",
  "booking.movedOut": "Moved out",
  "booking.declined": "Declined",
  "booking.expired": "Expired",

  // Freshness and badges
  updatedToday: "Updated today",
  updatedYesterday: "Updated yesterday",
  updatedDaysAgo: "Updated {days} days ago",
  verified: "✓ Verified",
  verificationPending: "Verification pending · {reason}",
  perBedMonth: "per bed / month",

  // App shells
  "nav.home": "Home",
  "nav.search": "Search",
  "nav.bookings": "Bookings",
  "nav.account": "Account",
  "home.title": "PGs and hostels in Hyderabad",
  "home.subtitle": "Verified listings with beds available now. No brokerage.",
  "home.searchPlaceholder": "Search locality, landmark or office",
  search: "Search",
  listYourPg: "List your PG",
  login: "Login",
  "login.title": "Log in to NivasGo",
  "login.phone": "Mobile number",
  "login.sendOtp": "Send OTP",
  "login.notYet": "Login is not enabled yet.",
  "mode.tenant": "Find a bed",
  "mode.owner": "I run a PG",
  "admin.title": "NivasGo admin console",
  "admin.signIn": "Sign in",
  "admin.email": "Work email",
  "admin.password": "Password",
  "admin.loggedNotice": "Every action in this console is logged.",
  "owner.title": "Owner console",
  "api.connected": "API connected",
  "api.unreachable": "API not reachable",
  "api.checking": "Checking API…",
  "language.switch": "Language",
} as const;

export type MessageKey = keyof typeof en;
