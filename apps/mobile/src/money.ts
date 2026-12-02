/**
 * Money typed on the phone → integer paise (CLAUDE.md: never floats). Pure, unit-tested.
 * "4500", "4,500", "₹4,500.5" → 450050; anything else (negative, 3 decimals, letters, > ₹99,99,999) → null.
 */
export function rupeesToPaise(text: string): number | null {
  const m = /^(\d{1,7})(?:\.(\d{1,2}))?$/.exec(text.replace(/[,\s₹]/g, ""));
  if (!m) return null;
  const paise = Number(m[1]) * 100 + Number((m[2] ?? "").padEnd(2, "0"));
  return paise > 0 ? paise : null;
}
