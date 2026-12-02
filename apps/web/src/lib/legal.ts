import type { MessageKey } from "@nivasgo/i18n";

/**
 * The legal pages (Phase 11). Text lives in @nivasgo/i18n (`legal.*`, en + te). Drafts until counsel signs
 * off: set LEGAL_REVIEWED=true on the web server then (go-live checklist), which removes the draft notice.
 *
 * The versions must match what sign-up records as accepted (API: TERMS_VERSION, PRIVACY_NOTICE_VERSION).
 */
export const LEGAL_DOCS = {
  terms: {
    title: "legal.nav.terms",
    sections: 10,
    version: process.env.TERMS_VERSION ?? "2026-11-v1",
  },
  privacy: {
    title: "legal.nav.privacy",
    sections: 9,
    version: process.env.PRIVACY_NOTICE_VERSION ?? "2026-11-v1",
  },
  refunds: { title: "legal.nav.refunds", sections: 5, version: "2026-12-v1" },
} as const satisfies Record<string, { title: MessageKey; sections: number; version: string }>;

export type LegalDoc = keyof typeof LEGAL_DOCS;

export const LEGAL_UPDATED = new Date("2026-12-02T00:00:00+05:30");

export function isLegalDoc(v: string): v is LegalDoc {
  return v in LEGAL_DOCS;
}

/** Section keys exist for 1..n (checked by the i18n types at the call site's cast). */
export function sectionKeys(doc: LegalDoc): { h: MessageKey; p: MessageKey }[] {
  return Array.from({ length: LEGAL_DOCS[doc].sections }, (_, i) => ({
    h: `legal.${doc}.s${i + 1}.h` as MessageKey,
    p: `legal.${doc}.s${i + 1}.p` as MessageKey,
  }));
}

export const legalReviewed = () => process.env.LEGAL_REVIEWED === "true";

/** The Grievance officer, from the web server's environment (never hard-coded). */
export function grievanceOfficer() {
  const e = process.env;
  return {
    name: e.GRIEVANCE_OFFICER_NAME ?? "",
    email: e.GRIEVANCE_OFFICER_EMAIL ?? "",
    phone: e.GRIEVANCE_OFFICER_PHONE ?? "",
    address: e.GRIEVANCE_OFFICER_ADDRESS ?? "",
    hours: e.GRIEVANCE_OFFICER_HOURS ?? "",
  };
}
