import { readFileSync } from "node:fs";
import { describe, expect, it } from "vitest";
import {
  en,
  errorMessage,
  formatDate,
  formatDateTime,
  formatDayMonth,
  formatFullDate,
  formatMonth,
  formatMonthName,
  formatPaise,
  formatPhone,
  formatTime,
  apiLanguage,
  hi,
  locales,
  monthBehindText,
  profitText,
  rentReminderText,
  whatsAppUrl,
  t,
  taskReason,
  taskTitle,
  te,
} from "../src";
import { renderHindiReviewFile, renderReviewFile } from "../scripts/review-file";

describe("wording table (docs/design/README.md)", () => {
  it("uses the mandatory English words", () => {
    expect(en.available).toBe("Available");
    expect(en.scheduleVisit).toBe("Schedule visit");
    expect(en.requestToBook).toBe("Request to book");
    expect(en.bookingAmount).toBe("Booking amount");
    expect(en.moveIn).toBe("Move-in");
    expect(en.moveOut).toBe("Move-out");
    expect(en.pendingRent).toBe("Pending rent");
    expect(en.payments).toBe("Payments");
    expect(en.bookingsAndVisits).toBe("Bookings & visits");
    expect(te.moveIn).toBe("చేరిక");
    expect(te.moveOut).toBe("వెళ్లిపోవడం");
  });

  it("never uses the banned words", () => {
    const banned = [
      /\bfree\b/i,
      /\btour\b/i,
      /visit first/i,
      /request visit/i,
      /book now/i,
      /book a bed/i,
      /\btoken\b/i,
      /\bcheck-?ins?\b/i,
      /\bcheck-?outs?\b/i,
      /\bdues\b/i,
      /my requests/i,
      /\bmoney\b/i,
      // Not a hotel (docs/design/README.md glossary): Move-in / Move-out, never nights.
      /\btonight\b/i,
      /stay the night/i,
      /\bper night\b/i,
    ];
    // "Money" names the owner console's nav group and phone tab only (Srini, 2026-12-07); the menu item is
    // still Payments, and "money" stays banned everywhere else.
    const moneyNav = new Set(["oc.nav.money", "oc.group.money"]);
    for (const [key, value] of Object.entries(en)) {
      for (const re of banned) {
        if (moneyNav.has(key) && re.source === String.raw`\bmoney\b`) continue;
        expect(value, `${key}: "${value}"`).not.toMatch(re);
      }
    }
    expect(en["oc.nav.money"]).toBe("Money");
  });

  it("uses PG only as a type name (umbrella words: place to live, property, room, bed)", () => {
    // Type labels and type pages name the type on purpose. The legal texts use the umbrella words too
    // (wording-only change, marked for counsel review in docs/legal/counsel-review.md).
    // home.hero.lead (app) and home.band.lead (web) list the types on purpose ("PGs, hostels, co-living and student housing").
    const exempt = /^(kind|kinds|typepage)\.|^home\.(hero|band)\.lead$/;
    for (const [lang, strings] of [
      ["en", en],
      ["te", te],
    ] as const) {
      for (const [key, value] of Object.entries(strings)) {
        if (exempt.test(key)) continue;
        expect(value, `${lang} ${key}: "${value}"`).not.toMatch(/\bPGs?\b|PGలు|పీజీ/);
      }
    }
  });

  it("the PG check catches a planted umbrella use (canary)", () => {
    expect("List your PG").toMatch(/\bPGs?\b|PGలు|పీజీ/);
    expect("మీ PGలు").toMatch(/\bPGs?\b|PGలు|పీజీ/);
  });

  it("has Hindi for every English key, with the same {placeholders}", () => {
    const vars = (s: string) => [...s.matchAll(/\{(\w+)\}/g)].map((m) => m[1]).sort();
    expect(Object.keys(hi).sort()).toEqual(Object.keys(en).sort());
    for (const [key, value] of Object.entries(hi)) {
      expect(value.trim(), key).not.toBe("");
      expect(vars(value), key).toEqual(vars(en[key as keyof typeof en]));
    }
    expect(t("hi", "header.findPlace")).toBe("जगह खोजें");
    expect(t("hi", "scheduleVisit")).toBe("विज़िट शेड्यूल करें");
    expect(locales).toEqual(["en", "te", "hi"]);
    expect(apiLanguage("hi")).toBe("hi");
  });

  it("uses the Hindi wording table and never the Hindi words for the banned ones", () => {
    expect(hi.available).toBe("उपलब्ध");
    expect(hi.moveIn).toBe("मूव-इन");
    expect(hi.moveOut).toBe("मूव-आउट");
    expect(hi.pendingRent).toBe("बकाया किराया");
    expect(hi.paymentDue).toBe("भुगतान बाकी");
    expect(hi.requestToBook).toBe("बुक करने का अनुरोध करें");
    expect(hi.bookingAmount).toBe("बुकिंग राशि");
    expect(hi.payments).toBe("भुगतान");
    expect(hi.bookingsAndVisits).toBe("बुकिंग और विज़िट");
    expect(hi.resident).toBe("निवासी");
    // free, tour, token, dues, check-in / check-out, book now / book a bed, my requests
    const banned = [
      /फ्री|फ़्री|मुफ़्त|मुफ्त/,
      /टूर/,
      /टोकन/,
      /ड्यूज़|ड्यूज/,
      /चेक[- ]?इन|चेक[- ]?आउट/,
      /अभी बुक करें|बेड बुक करें/,
      /मेरे अनुरोध/,
      /आज रात|रात ठहर/,
    ];
    // The free plan is "निःशुल्क" (without charge); "money" only names the owner nav group and phone tab.
    for (const [key, value] of Object.entries(hi)) {
      for (const re of banned) expect(value, `${key}: "${value}"`).not.toMatch(re);
    }
  });

  it("has Telugu for every English key", () => {
    expect(Object.keys(te).sort()).toEqual(Object.keys(en).sort());
    for (const [key, value] of Object.entries(te)) expect(value.trim(), key).not.toBe("");
  });
});

describe("errorMessage()", () => {
  it("gives 403 and 404 their own text, never 'Something went wrong' (Srini, 2026-12-11)", () => {
    for (const locale of ["en", "te"] as const) {
      const generic = t(locale, "error.generic");
      for (const code of ["forbidden", "not_found"]) {
        expect(errorMessage(locale, code)).not.toBe(generic);
      }
    }
    expect(errorMessage("en", "some_unknown_code")).toBe(t("en", "error.generic"));
  });
});

describe("t()", () => {
  it("fills placeholders in both languages", () => {
    expect(t("en", "bedsAvailable", { count: 3 })).toBe("3 beds available");
    expect(t("te", "bedsAvailable", { count: 3 })).toBe("3 బెడ్లు ఖాళీగా ఉన్నాయి");
  });

  it("keeps the virama visible when a Telugu value meets a Telugu suffix", () => {
    // Without the zero-width non-joiner "హైదరాబాద్" + "లో" fuses into "హైదరాబాద్లో" (seen on the search heading).
    expect(t("te", "home.titleCity", { city: "హైదరాబాద్" })).toBe("హైదరాబాద్‌లో నివసించడానికి వసతులు");
    // A value that ends in a vowel, or a Latin value, is left as it is.
    expect(t("te", "home.titleCity", { city: "విజయవాడ" })).toBe("విజయవాడలో నివసించడానికి వసతులు");
    expect(t("te", "home.inCityToday", { city: "Hyderabad" })).toBe("ఈ రోజు Hyderabadలో");
    expect(t("en", "home.titleCity", { city: "Hyderabad" })).toBe("Places to live in Hyderabad");
  });
});

describe("formats", () => {
  it("uses Indian digit grouping for money in paise", () => {
    expect(formatPaise(13850000)).toBe("₹1,38,500");
    expect(formatPaise(750000)).toBe("₹7,500");
    expect(() => formatPaise(10.5)).toThrow();
    // Whole rupees on screen (MONEY-WORDS.md): never "₹7,500.50".
    expect(formatPaise(750050)).toBe("₹7,501");
    expect(formatPaise(750049)).toBe("₹7,500");
    expect(formatPaise(-750050)).toBe("-₹7,501");
    expect(formatPaise(0)).toBe("₹0");
  });
  it("formats dates and times in IST", () => {
    const d = new Date("2026-12-02T12:30:00Z"); // 6:00 PM IST
    expect(formatDate("en", d)).toBe("Wed, 2 Dec");
    expect(formatTime(d)).toBe("6:00 PM");
  });
  it("formats Indian mobile numbers as +91 XXXXX XXXXX", () => {
    expect(formatPhone("+919000829660")).toBe("+91 90008 29660");
    expect(formatPhone("9000829660")).toBe("+91 90008 29660");
    expect(formatPhone("+91 90008 29660")).toBe("+91 90008 29660");
    expect(formatPhone("09000829660")).toBe("+91 90008 29660");
    expect(formatPhone("+4420123")).toBe("+4420123");
  });
});

describe("REVIEW-te.md", () => {
  it("is up to date (run: pnpm --filter @nivasgo/i18n review-file)", () => {
    const onDisk = readFileSync(new URL("../REVIEW-te.md", import.meta.url), "utf8");
    expect(onDisk).toBe(renderReviewFile());
  });
});

describe("REVIEW-hi.md", () => {
  it("is up to date and marks every Hindi string as a draft", () => {
    const onDisk = readFileSync(new URL("../REVIEW-hi.md", import.meta.url), "utf8");
    expect(onDisk).toBe(renderHindiReviewFile());
    expect(onDisk).toContain("draft, needs native review");
  });
});

describe("listing helpers", () => {
  const now = new Date("2026-12-02T10:00:00+05:30");
  it("says how fresh availability is, in IST days", async () => {
    const { freshnessText } = await import("../src/index");
    expect(freshnessText("en", "2026-12-02T00:30:00+05:30", now)).toBe("Updated today");
    expect(freshnessText("en", "2026-12-01T23:59:00+05:30", now)).toBe("Updated yesterday");
    expect(freshnessText("en", "2026-11-28T09:00:00+05:30", now)).toBe("Updated 4 days ago");
    // 20:00 UTC on 1 Dec is already 2 Dec in IST.
    expect(freshnessText("en", "2026-12-01T20:00:00Z", now)).toBe("Updated today");
  });
  it("formats beds, distances, clock times and lists", async () => {
    const { bedsAvailableText, formatDistance, formatClock, listText, formatDayMonth } =
      await import("../src/index");
    expect(bedsAvailableText("en", 1)).toBe("1 bed available");
    expect(bedsAvailableText("en", 3)).toBe("3 beds available");
    expect(formatDistance("en", 640)).toBe("600 m");
    expect(formatDistance("en", 40)).toBe("100 m");
    expect(formatDistance("en", 1240)).toBe("1.2 km");
    expect(formatClock("22:30:00")).toBe("10:30 PM");
    expect(formatClock("00:05")).toBe("12:05 AM");
    const { formatClockRange, formatClockShort } = await import("../src/index");
    expect(formatClockShort("10:00:00")).toBe("10\u00a0AM");
    expect(formatClockShort("20:30")).toBe("8:30\u00a0PM");
    // One line: no-break spaces inside each time, a word joiner after the en dash.
    expect(formatClockRange("10:00", "20:00").replace(/\u00a0/g, " ")).toBe(
      "10 AM\u2013\u20608 PM",
    );
    expect(listText("en", ["2", "3"])).toBe("2 & 3");
    expect(listText("en", ["a", "b", "c"])).toBe("a, b & c");
    expect(formatDayMonth("en", "2026-12-15", now)).toBe("15 Dec");
    expect(formatDayMonth("en", "2027-01-04", now)).toBe("4 Jan 2027");
  });
  it("names the billing month in the reader's language", async () => {
    expect(formatMonthName("en", "2026-12")).toBe("December");
    expect(formatMonthName("te", "2026-12")).toBe("డిసెంబర్");
    expect(t("en", "oc.pay.alreadyBilled", { month: formatMonthName("en", "2026-12") })).toBe(
      "December rent already added.",
    );
  });
  it("says which floor a room type is on, and why a Safe Stay badge is not active", async () => {
    const { floorText, badgeReasonText } = await import("../src/index");
    expect(floorText("en", [1])).toBe("Floor 1");
    expect(floorText("en", [0])).toBe("Ground floor");
    expect(floorText("en", [2, 1, 2])).toBe("Floors 1 & 2");
    expect(floorText("te", [1])).toBe("1వ అంతస్తు");
    expect(badgeReasonText("en", "police_verification:8_not_verified")).toBe(
      "Police verification not done for 8 current residents.",
    );
    expect(badgeReasonText("en", "police_verification:1_not_verified")).toBe(
      "Police verification not done for 1 current resident.",
    );
    expect(badgeReasonText("en", "cctv:check_overdue")).toBe(
      "The last CCTV check is more than 7 days old.",
    );
  });
});

describe("tasks", () => {
  it("names starter tasks in the reader's language and keeps typed titles", () => {
    expect(taskTitle("en", { title: null, title_key: "confirm_beds" })).toBe("Confirm beds today");
    expect(taskTitle("te", { title: null, title_key: "confirm_beds" })).toBe("ఈరోజు బెడ్లను నిర్ధారించండి");
    expect(taskTitle("te", { title: "Fix the geyser", title_key: null })).toBe("Fix the geyser");
    expect(taskTitle("en", { title: null, title_key: "unknown_key" })).toBe("");
    expect(taskReason("en", "rent_overdue", { count: 3, amount_paise: 2250000 })).toBe(
      "3 residents have rent pending for more than 5 days: ₹22,500 in all.",
    );
    expect(taskReason("en", "police_pending", { count: 1 })).toBe(
      "1 resident is not police-verified yet.",
    );
    const now = new Date("2026-12-05T10:00:00+05:30");
    expect(
      taskReason("en", "licence_expiring", { doc_type: "fire_noc", expires_on: "2026-12-20" }, now),
    ).toBe("Fire NOC expires on 20 Dec.");
    expect(
      taskReason("en", "licence_expiring", { doc_type: "fire_noc", expires_on: "2026-12-01" }, now),
    ).toBe("Fire NOC expired on 1 Dec.");
    expect(taskReason("en", null, {})).toBe("");
  });
});

describe("monthBehindText (Money's So far this month)", () => {
  const now = new Date("2026-12-07T10:00:00+05:30");
  it("says why in plain words, never a minus sign", () => {
    const text = monthBehindText(
      "en",
      { profitPaise: -450000, salariesPaidOn: "2026-12-01", pendingRentPaise: 1600000 },
      now,
    );
    expect(text).toBe(
      "Spent more than received so far: salaries were paid on 1 Dec, ₹16,000 rent still to collect",
    );
    expect(text).not.toMatch(/-₹|−/);
    expect(monthBehindText("te", { profitPaise: -1, pendingRentPaise: 1600000 }, now)).toContain(
      "₹16,000",
    );
  });
  it("gives only the reasons the figures show, and nothing when the month is not behind", () => {
    expect(monthBehindText("en", { profitPaise: -100, pendingRentPaise: 0 }, now)).toBe(
      "Spent more than received so far",
    );
    expect(monthBehindText("en", { profitPaise: 0, salariesPaidOn: "2026-12-01" }, now)).toBeNull();
    expect(monthBehindText("en", { profitPaise: 5000 }, now)).toBeNull();
  });
});

describe("rentReminderText and whatsAppUrl (Remind on WhatsApp)", () => {
  const r = { name: "Mahesh", property: "Ashoka Men's PG", amountPaise: 850000, period: "2026-12" };
  it("writes the reminder in English, with and without the pay link", () => {
    expect(rentReminderText("en", r)).toBe(
      "Hello Mahesh, this is a reminder from Ashoka Men's PG. Your pending rent up to December is ₹8,500. Please pay when you can. Thank you.",
    );
    const link = "https://nivasgo.in/pay/AbCdEfGhIjKlMnOpQrStUv";
    expect(rentReminderText("en", { ...r, payUrl: link })).toBe(
      `Hello Mahesh, this is a reminder from Ashoka Men's PG. Your pending rent up to December is ₹8,500. You can pay online here: ${link}\nThank you.`,
    );
  });
  it("writes it in Telugu, with the Telugu month, and the link only when there is one", () => {
    const text = rentReminderText("te", r);
    expect(text).toContain("Mahesh గారు");
    expect(text).toContain("డిసెంబర్ వరకు మీ బాకీ అద్దె ₹8,500");
    expect(text).not.toContain("http");
    expect(rentReminderText("te", { ...r, payUrl: "https://x.in/pay/tok" })).toContain(
      "చెల్లించవచ్చు: https://x.in/pay/tok",
    );
  });
  it("never says dues or shows a minus", () => {
    for (const l of ["en", "te"] as const) expect(rentReminderText(l, r)).not.toMatch(/dues|-₹/i);
  });
  it("opens wa.me with the number and the text encoded", () => {
    expect(whatsAppUrl("+919000010001")).toBe("https://wa.me/919000010001");
    expect(whatsAppUrl("90000 10001", "Hi & bye\n₹1")).toBe(
      "https://wa.me/919000010001?text=Hi%20%26%20bye%0A%E2%82%B91",
    );
  });
});

describe("profitText (Income & expenses loss wording, same as Money)", () => {
  it("says a loss in words without a minus sign", () => {
    expect(profitText("en", -215000, true)).toEqual({
      amount: "₹2,150",
      loss: true,
      sentence: "Spent more than received so far",
    });
    expect(profitText("en", -215000, false).sentence).toBe("Spent more than received");
    expect(profitText("te", -215000, true).sentence).toBe(te["money.spentMore"]);
    expect(profitText("te", -215000, false).amount).not.toContain("-");
  });
  it("keeps a profit as it is", () => {
    expect(profitText("en", 30000, true)).toEqual({ amount: "₹300", loss: false, sentence: null });
    expect(profitText("en", 0, false).loss).toBe(false);
  });
});

describe("role names", () => {
  // Every role the API can grant (app/permissions.py ROLES) is shown by its name, never its raw key.
  const permissions = readFileSync(
    new URL("../../../apps/api/app/permissions.py", import.meta.url),
    "utf8",
  );
  const roles = [...permissions.matchAll(/^ {4}"(\w+)": Role\(/gm)].map((m) => m[1]!);

  it("finds the roles in permissions.py", () => {
    expect(roles).toEqual(expect.arrayContaining(["tenant", "owner", "warden", "staff"]));
  });

  it.each(["en", "te"] as const)("has a %s name for every role", (locale) => {
    for (const role of roles) {
      const dict: Record<string, string> = locale === "en" ? en : te;
      expect(dict[`role.${role}`], `role.${role} missing in ${locale}`).toBeTruthy();
      const text = t(locale, `role.${role}` as never);
      expect(text, `role.${role} (${locale})`).not.toBe(`role.${role}`);
      expect(text).not.toBe(role);
      expect(text.length).toBeGreaterThan(0);
    }
  });
});

describe("written dates follow the screen language", () => {
  const ENGLISH_NAMES =
    /\b(Jan(uary)?|Feb(ruary)?|Mar(ch)?|Apr(il)?|May|Jun(e)?|Jul(y)?|Aug(ust)?|Sep(t(ember)?)?|Oct(ober)?|Nov(ember)?|Dec(ember)?|Mon(day)?|Tue(s(day)?)?|Wed(nesday)?|Thu(r(s(day)?)?)?|Fri(day)?|Sat(urday)?|Sun(day)?)\b/;
  const NOW = new Date("2026-06-15T06:00:00Z");

  it("Telugu has no English month or weekday names, in any month or weekday", () => {
    // 2026-12-07 is a Monday: seven consecutive days cover every weekday.
    for (let i = 0; i < 7; i++) {
      const d = new Date(Date.UTC(2026, 11, 7 + i, 6));
      expect(formatDate("te", d)).not.toMatch(ENGLISH_NAMES);
    }
    for (let m = 1; m <= 12; m++) {
      const iso = `2026-${String(m).padStart(2, "0")}-15`;
      expect(formatDayMonth("te", iso, NOW)).not.toMatch(ENGLISH_NAMES);
      expect(formatDayMonth("te", `2027-${String(m).padStart(2, "0")}-04`, NOW)).not.toMatch(
        ENGLISH_NAMES,
      );
      expect(formatMonth("te", iso)).not.toMatch(ENGLISH_NAMES);
      expect(formatMonthName("te", iso)).not.toMatch(ENGLISH_NAMES);
      expect(formatFullDate("te", iso)).not.toMatch(ENGLISH_NAMES);
      expect(formatDateTime("te", `${iso}T12:30:00Z`)).not.toMatch(ENGLISH_NAMES);
    }
  });

  it("English output is unchanged", () => {
    expect(formatDate("en", new Date("2026-12-02T12:30:00Z"))).toBe("Wed, 2 Dec");
    expect(formatDayMonth("en", "2026-12-15", NOW)).toBe("15 Dec");
    expect(formatDayMonth("en", "2027-12-15", NOW)).toBe("15 Dec 2027");
    expect(formatMonth("en", "2026-11-01")).toBe("Nov 2026");
    expect(formatFullDate("en", "2026-12-02")).toBe("2 Dec 2026");
    expect(formatFullDate("en", null)).toBe("—");
    expect(formatDateTime("en", "2026-12-02T12:30:00Z")).toBe("Wed, 2 Dec, 6:00 PM");
    expect(formatDateTime("en", undefined)).toBe("—");
  });

  it("Telugu differs from English", () => {
    expect(formatDate("te", new Date("2026-12-02T12:30:00Z"))).not.toBe("Wed, 2 Dec");
    expect(formatMonth("te", "2026-11-01")).not.toBe("Nov 2026");
  });
});

describe("searchSummaryLine", () => {
  it("folds the four search fields into one line", async () => {
    const { searchSummaryLine } = await import("../src/index");
    expect(searchSummaryLine("en", { place: "Hyderabad" })).toBe(
      "Hyderabad · Anyone · Any time · Any budget",
    );
    expect(
      searchSummaryLine("en", { place: "Madhapur", gender: "girls", rentMaxPaise: 800000 }),
    ).toBe("Madhapur · Girls · Any time · Under ₹8,000");
  });
});
