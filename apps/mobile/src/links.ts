/**
 * Deep links (docs/adr/0024): which app screen a link opens. Used for links opened from SMS, WhatsApp,
 * email or the browser (https://<web domain>/…, nivasgo://…) and for tapped push notifications. Pure:
 * no React Native imports, so it is unit-tested (test/links.test.ts).
 *
 * Only known paths with well-formed ids are mapped; anything else opens the home screen. A link to
 * another host is never followed into the app.
 */

const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const SLUG = /^[a-z0-9-]{1,120}$/;
/** The 8-character code of a short request link (apps/api request_link_codes): no 0, O, 1 or I. */
const LINK_CODE = /^[A-HJ-NP-Z2-9]{8}$/i;
const REFERENCE = /^ng_[0-9a-f]{24}$/;
/** Readable booking and visit references (BK-, VS-) in links from messages. */
const REQUEST_REF = /^(BK|VS)-[2-9A-HJ-NP-Z]{6}$/;
/** A pay link's secret token (apps/api payments.create_link: 16 random bytes, base64url). */
const PAY_TOKEN = /^[A-Za-z0-9_-]{16,64}$/;

/** A password reset link's token (apps/api accounts.send_reset_link: token_urlsafe(32), 43 characters). */
const RESET_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

/** An invite link's secret token (apps/api invites: 32-64 base64url characters). */
const INVITE_TOKEN = /^[A-Za-z0-9_-]{32,64}$/;

/** Where a push without a link opens, by event (app/notifications/catalog.py REQUEST_EVENTS). */
const EVENT_PATHS: Record<string, string> = {
  "visit.requested": "/owner/requests",
  "visit.time_accepted": "/owner/requests",
  "visit.cancelled": "/owner/requests",
  "booking.requested": "/owner/requests",
  "booking.hold_released": "/owner/requests",
  "review.new": "/owner/reviews",
  "compliance.rejected": "/owner/compliance",
  "listing.suspended": "/owner",
  "review.published": "/account/reviews",
  "review.rejected": "/account/reviews",
  "dispute.resolved": "/account",
  "complaint.raised": "/owner/complaints",
  "complaint.updated": "/account/complaints",
  "data_request.closed": "/account",
};

export type LinkInput = { url?: string | null; event?: string | null };

type Parsed = { path: string; query: Record<string, string> };

/** scheme://host/path?query, or /path?query. React Native's URL lacks pathname/searchParams. */
function split(raw: string): { scheme: string; host: string; path: string; query: string } | null {
  const m = /^(?:([a-z][a-z0-9+.-]*):\/\/([^/?#]*))?([^?#]*)(?:\?([^#]*))?/i.exec(raw.trim());
  if (!m) return null;
  return {
    scheme: (m[1] ?? "").toLowerCase(),
    host: (m[2] ?? "").toLowerCase(),
    path: m[3] ?? "",
    query: m[4] ?? "",
  };
}

function parse(raw: string, webHost: string | null): Parsed | null {
  const p = split(raw);
  if (!p) return null;
  let path: string;
  if (!p.scheme) {
    if (!p.path.startsWith("/")) return null;
    path = p.path;
  } else if (p.scheme === "nivasgo") {
    path = `/${p.host}${p.path === "/" ? "" : p.path}`; // nivasgo://bookings?id=… → /bookings
  } else if (
    (p.scheme === "https" || p.scheme === "http") &&
    webHost &&
    p.host === webHost.toLowerCase()
  ) {
    path = p.path || "/";
  } else return null;
  const query: Record<string, string> = {};
  for (const pair of p.query.split("&")) {
    const [k, v = ""] = pair.split("=");
    if (!k) continue;
    try {
      query[decodeURIComponent(k)] = decodeURIComponent(v.replace(/\+/g, " "));
    } catch {
      /* ignore malformed */
    }
  }
  return { path, query };
}

/** The app path for a link, or null when it isn't ours (then the caller does nothing). */
export function appPathFor(input: LinkInput, webHost: string | null): string | null {
  const u = input.url ? parse(input.url, webHost) : null;
  if (u) {
    const parts = u.path.split("/").filter(Boolean);
    const [first, second, third] = parts;
    if (!first) return "/";
    if (first === "listing" && second && SLUG.test(second)) return `/listing/${second}`;
    if (first === "pg" && third && SLUG.test(third)) return `/listing/${third}`; // /pg/<city>/<slug>
    if (first === "search") return "/search";
    if (first === "shortlist") return "/shortlist";
    if (first === "bookings") {
      const ref = u.query.ref;
      if (ref && REQUEST_REF.test(ref)) return `/bookings?ref=${ref}`;
      const id = u.query.id; // links sent before readable references
      return id && UUID.test(id) ? `/bookings?id=${id}` : "/bookings";
    }
    if (first === "payment" && second && REFERENCE.test(second)) return `/payment/${second}`;
    // A resident's pay link (and its /upi page) opens the app's pay screen: no login, the token is the proof.
    if (first === "pay" && second && PAY_TOKEN.test(second)) return `/pay/${second}`;
    // An invite link (resident or team member) opens the app's invite screen.
    if (first === "i" && second && INVITE_TOKEN.test(second)) return `/invite/${second}`;
    // The emailed reset link opens the app's Reset password screen (never the browser); a bad token still lands
    // there and shows "link invalid" with a way to ask for a new one.
    if (first === "reset-password") {
      const token = u.query.token;
      return token && RESET_TOKEN.test(token)
        ? `/reset-password?token=${token}`
        : "/reset-password";
    }
    if (first === "forgot-password") return "/forgot-password";
    if (first === "reviews") return "/account/reviews";
    if (first === "complaints") return "/account/complaints";
    if (first === "account") return "/account";
    if (first === "r") {
      // The short link in an owner's SMS or push: the screen resolves the code for the logged-in owner.
      return second && LINK_CODE.test(second)
        ? `/owner/link?code=${second.toUpperCase()}`
        : "/owner/requests";
    }
    if (first === "owner") {
      if (second === "link") {
        const code = u.query.code;
        return code && LINK_CODE.test(code)
          ? `/owner/link?code=${code.toUpperCase()}`
          : "/owner/requests";
      }
      if (second === "requests") {
        // Accept / Decline in the owner's WhatsApp or email: that request with the sheet or the reasons open.
        const { booking, reply } = u.query;
        if (booking && UUID.test(booking)) {
          // A push or an SMS link opens the request itself; Accept / Decline also open the sheet or the reasons.
          return reply === "accept" || reply === "decline"
            ? `/owner/requests?booking=${booking}&reply=${reply}`
            : `/owner/requests?booking=${booking}`;
        }
        return "/owner/requests";
      }
      if (second === "payments") return "/owner/rent";
      if (second === "beds") return "/owner/beds";
      if (second === "complaints") return "/owner/complaints";
      return "/owner";
    }
    return "/";
  }
  if (input.event) return EVENT_PATHS[input.event] ?? "/bookings";
  return input.url ? null : "/";
}

/** The host of the web domain, from EXPO_PUBLIC_WEB_URL ("https://nivasgo.in" → "nivasgo.in"). */
export function webHostOf(webUrl: string | undefined): string | null {
  if (!webUrl) return null;
  return split(webUrl)?.host || null;
}

/**
 * A logged-out owner who opens a request link logs in first and returns to it with the sheet open. The screen they
 * wanted travels as `/login?next=<path>`; this is the login href for that path and its query (only owner screens,
 * so a link can never send anyone elsewhere).
 */
export function loginHrefFor(path: string, query: Record<string, string | undefined> = {}): string {
  const pairs = Object.entries(query).filter((e): e is [string, string] => !!e[1]);
  const qs = pairs.map(([k, v]) => `${encodeURIComponent(k)}=${encodeURIComponent(v)}`).join("&");
  const next = `${path}${qs ? `?${qs}` : ""}`;
  return safeReturnPath(next) ? `/login?next=${encodeURIComponent(next)}` : "/login";
}

/** `next` from the login screen if it is an owner screen or an invite screen of this app (never an external or protocol-relative URL). */
export function safeReturnPath(next: string | null | undefined): string | null {
  if (!next) return null;
  if (/^\/invite\/[A-Za-z0-9_-]{32,64}$/.test(next)) return next;
  if (!/^\/owner(\/[a-z0-9-]+)*(\?[A-Za-z0-9=&%._-]*)?$/.test(next)) return null;
  return next;
}
