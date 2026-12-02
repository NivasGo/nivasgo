/**
 * Where to send someone after logging in (`?next=`): only a path on this same site. Refuses absolute URLs,
 * protocol-relative ones (`//evil.com`), backslash tricks (`/\evil.com`, which browsers read as `//`),
 * whitespace and control characters. Returns the normalised path, or undefined.
 */
const BASE = "https://nivasgo.invalid";

// A backslash, any whitespace, or a control character.
// eslint-disable-next-line no-control-regex -- control characters are exactly what is refused
const UNSAFE = /[\\\s\u0000-\u001f\u007f]/;

export function safeRedirectPath(next: string | undefined | null): string | undefined {
  if (!next || !next.startsWith("/") || next.startsWith("//")) return undefined;
  if (UNSAFE.test(next)) return undefined;
  try {
    const url = new URL(next, BASE);
    if (url.origin !== BASE) return undefined;
    return `${url.pathname}${url.search}${url.hash}`;
  } catch {
    return undefined;
  }
}
