/** A readable reference's hyphen (BK-, PY-, RF-, MI-, VS-; ADR 0027). */
const REF_HYPHEN = /\b([A-Z]{2})-(?=[A-Z0-9]{6})/g;

/**
 * Keeps readable references in one piece on screen: a word joiner (U+2060, invisible) after the hyphen stops a line
 * breaking inside "BK-QCPWDN". For display only: never send the result to the API or put it in a link.
 */
export function keepRefs(text: string): string {
  return text.replace(REF_HYPHEN, "$1-⁠");
}
