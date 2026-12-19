function normalize(phone: string): string | null {
  const digits = phone.replace(/\D/g, "").replace(/^91(?=\d{10}$)/, "");
  return /^[6-9]\d{9}$/.test(digits) ? `+91${digits}` : null;
}

/** One field takes a mobile or an email: an exact email (any case) or an exact 10-digit number, nothing partial. */
export function parsePerson(raw: string): { phone: string } | { email: string } | null {
  const v = raw.trim();
  if (v.includes("@")) {
    const email = v.toLowerCase();
    return /^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email) && email.length <= 254 ? { email } : null;
  }
  const phone = normalize(v);
  return phone ? { phone } : null;
}

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;

/** ?ids= from a lookup: account ids only (never the phone or email), at most 5. */
export function lookupIds(raw: string | undefined): string[] {
  return (raw ?? "")
    .split(",")
    .filter((id) => UUID.test(id))
    .slice(0, 5);
}
