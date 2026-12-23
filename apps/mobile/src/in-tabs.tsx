import { usePathname } from "expo-router";
import { createContext, useContext } from "react";
import type { Edge } from "react-native-safe-area-context";

/**
 * True on screens shown inside the tenant tab navigator (app/(tabs)/_layout.tsx): its fixed NivasGo header
 * already covers the top inset and the tab bar the bottom one, so a screen adds only the side insets.
 */
export const InTabs = createContext(false);

/**
 * Hidden tab screens that bring their own back bar (listing, account sub-pages, payment, report). The navigator
 * shows no NivasGo header on them (one header only), so they pad for the status bar themselves. The tab bar stays.
 */
export const OWN_BAR_SCREENS = [
  "listing/[slug]",
  "account/complaints",
  "account/notifications",
  "account/privacy",
  "account/reviews",
  "payment/choose",
  "payment/[reference]",
  "payment/upi/[ref]",
  "report/[bookingId]",
] as const;

/** Whether a URL path (e.g. "/listing/some-pg", "/account/privacy") is one of the own-bar screens. */
export function hasOwnBar(pathname: string): boolean {
  const [first, second] = pathname.split("/").filter(Boolean);
  if (first === "account") return !!second;
  return first === "listing" || first === "payment" || first === "report";
}

/** Safe-area edges for a screen: all it asks for outside the tabs, only the sides inside them (and the top on own-bar screens). */
export function useScreenEdges(outside: Edge[]): Edge[] {
  const inTabs = useContext(InTabs);
  const ownBar = hasOwnBar(usePathname());
  if (!inTabs) return outside;
  return outside.filter((e) => e === "left" || e === "right" || (e === "top" && ownBar));
}
