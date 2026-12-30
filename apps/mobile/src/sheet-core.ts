/** Bottom-sheet rules (src/Sheet.tsx). Pure, unit-tested. */

/** A drag this far down (dp) closes the sheet; a low sheet needs only this share of its height (little room below). */
export const DISMISS_DRAG = 96;
export const DISMISS_SHARE = 0.25;
/** A downward fling this fast (dp/ms) closes it even when short. */
export const DISMISS_FLING = 0.8;
/** A fling shorter than this is a tap's jitter. */
const FLING_MIN_DRAG = 16;

/**
 * Whether a finger lifted after moving `dy` down at `vy` closes a sheet `height` tall (0: not measured yet);
 * otherwise it springs back.
 */
export function dragDismisses(dy: number, vy: number, height = 0): boolean {
  const far = height > 0 ? Math.min(DISMISS_DRAG, height * DISMISS_SHARE) : DISMISS_DRAG;
  return dy >= far || (dy >= FLING_MIN_DRAG && vy >= DISMISS_FLING);
}

/** A downward drag (not a tap, a sideways or an upward move) on the handle or header takes the touch. */
export function startsDrag(dx: number, dy: number): boolean {
  return dy > 6 && dy > Math.abs(dx);
}

/**
 * The "Log in or continue as guest" sheet: only on the request form the person is looking at. The form stays
 * mounted in the tabs, so after Log out it must not open its sheet over other screens.
 */
export function guestSheetOpen(focused: boolean, loggedIn: boolean, asGuest: boolean): boolean {
  return focused && !loggedIn && !asGuest;
}
