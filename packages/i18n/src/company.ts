/**
 * Who runs NivasGo: the operator and data fiduciary named in the footer, Contact us and the legal pages
 * (web, admin and the app). The ONLY place these facts are written. An empty value is not shown anywhere
 * (never a made-up one): the CIN and the registered office are added here once Srini confirms them.
 */
export const COMPANY = {
  legalName: "DeepTrics Software Solutions Pvt Ltd",
  /** Corporate Identity Number (Ministry of Corporate Affairs). */
  cin: "",
  /** Registered office, one line. */
  address: "",
  /** The mailbox for general questions about NivasGo and its legal pages. */
  email: "support@nivasgo.com",
} as const;

/**
 * The Grievance officer (IT Rules 2021, DPDP Act 2023). No personal phone number (Srini, 2027-01-01). Name and
 * email stay in Latin script in every language; the designation is translated (legal.grievance.designationValue).
 */
export const GRIEVANCE_OFFICER = {
  name: "Vamsi Manala",
  email: "grievance@nivasgo.com",
} as const;

/** The calendar year in India, for "© {year}" lines (the server clock runs in UTC). */
export function indiaYear(now: Date = new Date()): number {
  return Number(
    new Intl.DateTimeFormat("en-IN", { year: "numeric", timeZone: "Asia/Kolkata" }).format(now),
  );
}
