import { createContext, useContext } from "react";
import type { Edge } from "react-native-safe-area-context";

/**
 * True on screens shown inside the tenant tab navigator (app/(tabs)/_layout.tsx): its fixed NivasGo header
 * already covers the top inset and the tab bar the bottom one, so a screen adds only the side insets.
 */
export const InTabs = createContext(false);

/** Safe-area edges for a screen: all it asks for outside the tabs, only the sides inside them. */
export function useScreenEdges(outside: Edge[]): Edge[] {
  return useContext(InTabs) ? outside.filter((e) => e === "left" || e === "right") : outside;
}
