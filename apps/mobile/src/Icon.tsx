import type { ReactNode } from "react";
import { View } from "react-native";
import Svg, { Circle, Path, Rect } from "react-native-svg";
import { color, tokens, useMetrics } from "@/theme";

/**
 * The web's line icons (apps/web/src/components/icons.tsx: 24 px grid, 2 px stroke), drawn with
 * react-native-svg. Decorative: screen readers skip them; the text next to them says what they mean.
 */
export type IconName =
  | "all"
  | "pg"
  | "hostel"
  | "coliving"
  | "student_housing"
  | "shield"
  | "refresh"
  | "eye"
  | "tag-off"
  | "search"
  | "office"
  | "college"
  | "metro"
  | "railway"
  | "bus"
  | "meals"
  | "snow"
  | "fan"
  | "gate"
  | "camera"
  | "warden"
  | "pin"
  | "bell"
  | "bolt"
  | "clock"
  | "check"
  | "alert"
  | "leaf"
  | "drumstick"
  | "calendar"
  | "wallet"
  | "door"
  | "home"
  | "rupee"
  | "users"
  | "list"
  | "chart"
  | "star"
  | "heart"
  | "menu"
  | "user"
  | "card"
  | "inbox"
  | "book"
  | "plus"
  | "crop"
  | "sliders"
  | "tag"
  | "chevron-right"
  | "chevron-down"
  | "globe"
  | "mobile"
  | "copy"
  | "share";

const PATHS: Record<IconName, ReactNode> = {
  all: <Path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
  pg: <Path d="M3 18v-6h18v6M3 18v2M21 18v2M3 12V8a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v4" />,
  hostel: <Path d="M4 3v18M20 3v18M4 9h16M4 15h16M8 6.5h5M8 12.5h5" />,
  coliving: (
    <>
      <Path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3" />
      <Path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3zM5 18v2M19 18v2" />
    </>
  ),
  student_housing: (
    <Path d="m3 9 9-5 9 5-9 5-9-5ZM7 11.5V16c0 1.5 2.2 3 5 3s5-1.5 5-3v-4.5M21 9v5" />
  ),
  shield: <Path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3Zm-3 9 2 2 4-4" />,
  refresh: (
    <Path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4" />
  ),
  eye: (
    <>
      <Path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <Circle cx="12" cy="12" r="3" />
    </>
  ),
  "tag-off": (
    <>
      <Path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-8 8-9-8Z" />
      <Circle cx="7.5" cy="7.5" r="1.2" />
      <Path d="M3 21 21 3" />
    </>
  ),
  search: (
    <>
      <Circle cx="11" cy="11" r="7" />
      <Path d="m20 20-3.5-3.5" />
    </>
  ),
  office: (
    <Path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M2 21h20M8 8h3M8 12h3M8 16h3" />
  ),
  college: <Path d="m2 9 10-5 10 5-10 5L2 9Zm4 2.5V17c2 2 10 2 12 0v-5.5" />,
  metro: (
    <>
      <Rect x="5" y="3" width="14" height="14" rx="3" />
      <Path d="M5 11h14M8.5 14.5h.01M15.5 14.5h.01M8 21l1.5-4M16 21l-1.5-4" />
    </>
  ),
  railway: (
    <Path d="M7 3h10a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2ZM5 10h14M8 21l2-4M16 21l-2-4M9 7h6" />
  ),
  bus: (
    <>
      <Rect x="4" y="3" width="16" height="15" rx="3" />
      <Path d="M4 11h16M8 21v-3M16 21v-3M8 14.5h.01M16 14.5h.01" />
    </>
  ),
  meals: <Path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 1-3 4-3 7h3" />,
  snow: <Path d="M12 2v20M4.5 6.5l15 11M19.5 6.5l-15 11M9 4l3 2 3-2M9 20l3-2 3 2" />,
  fan: (
    <>
      <Circle cx="12" cy="12" r="2" />
      <Path d="M12 10c0-4 1-7 4-7s3 4-4 7ZM14 12c4 0 7 1 7 4s-4 3-7-4ZM12 14c0 4-1 7-4 7s-3-4 4-7ZM10 12c-4 0-7-1-7-4s4-3 7 4Z" />
    </>
  ),
  gate: <Path d="M4 21V8l8-5 8 5v13M8 21v-8h8v8M12 13v8" />,
  camera: (
    <>
      <Path d="M3 8h13l5-3v10l-5-3H3z" />
      <Path d="M8 12v4M5 20h6" />
    </>
  ),
  warden: (
    <>
      <Circle cx="12" cy="8" r="4" />
      <Path d="M4 21c0-4 3.5-7 8-7s8 3 8 7M9 4.5 12 3l3 1.5" />
    </>
  ),
  pin: (
    <>
      <Path d="M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12Z" />
      <Circle cx="12" cy="9" r="2.5" />
    </>
  ),
  bell: <Path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2Zm4 4h4" />,
  bolt: <Path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />,
  clock: (
    <>
      <Circle cx="12" cy="12" r="9" />
      <Path d="M12 7v5l3 2" />
    </>
  ),
  check: <Path d="m5 12 4.5 4.5L19 7" />,
  alert: <Path d="M12 3 2 20h20L12 3Zm0 7v4m0 3.5v.01" />,
  leaf: <Path d="M5 19c0-9 6-14 15-14 0 9-5 15-14 15H5Zm0 0 8-8" />,
  drumstick: (
    <Path d="M15.5 3a5.5 5.5 0 0 0-4.6 8.5L5 17.4a2 2 0 1 0 1.6 1.6l5.9-5.9A5.5 5.5 0 1 0 15.5 3Z" />
  ),
  calendar: (
    <>
      <Rect x="3" y="5" width="18" height="16" rx="2" />
      <Path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  wallet: <Path d="M3 7a2 2 0 0 1 2-2h13v4M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2Zm13 7h.01" />,
  door: <Path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18M15 12h.01" />,
  // Owner mode (tab bar, Today, More): the same shapes as the web console's icons.
  home: <Path d="M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10" />,
  rupee: <Path d="M7 4h11M7 9h11M7 4h3a5 5 0 0 1 0 10H7l8 7" />,
  users: (
    <>
      <Circle cx="9" cy="8" r="3.5" />
      <Path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2 .6 3.5 2.8 3.5 6" />
    </>
  ),
  list: <Path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
  chart: <Path d="M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6" />,
  share: <Path d="M12 15V3m0 0L8 7m4-4 4 4M5 12v7a2 2 0 0 0 2 2h10a2 2 0 0 0 2-2v-7" />,
  heart: <Path d="M12 20s-7-4.4-7-10a4 4 0 0 1 7-2.6A4 4 0 0 1 19 10c0 5.6-7 10-7 10z" />,
  star: <Path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3Z" />,
  menu: <Path d="M4 6h16M4 12h16M4 18h16" />,
  user: (
    <>
      <Circle cx="12" cy="8" r="4" />
      <Path d="M4 21c0-4 3.5-7 8-7s8 3 8 7" />
    </>
  ),
  card: (
    <>
      <Rect x="3" y="5" width="18" height="14" rx="2" />
      <Path d="M3 10h18M7 15h4" />
    </>
  ),
  inbox: <Path d="M3 13h5l1.5 3h5l1.5-3h5M5 5h14l2 8v6H3v-6l2-8Z" />,
  book: <Path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Zm0 13a3 3 0 0 1 3-3h11M9 8h6" />,
  plus: <Path d="M12 5v14M5 12h14" />,
  // Photo editor tabs (Crop · Adjust · Tag).
  crop: <Path d="M6 2v14a2 2 0 0 0 2 2h14M2 6h14a2 2 0 0 1 2 2v14" />,
  sliders: <Path d="M4 6h10M18 6h2M4 12h2M10 12h10M4 18h12M20 18h0M14 4v4M8 10v4M16 16v4" />,
  tag: (
    <>
      <Path d="M3 12V4h8l10 10-8 8L3 12Z" />
      <Path d="M7.5 8.5h.01" />
    </>
  ),
  "chevron-right": <Path d="m9 6 6 6-6 6" />,
  "chevron-down": <Path d="m6 9 6 6 6-6" />,
  globe: (
    <Path d="M3 12a9 9 0 1 0 18 0 9 9 0 0 0-18 0Zm0 0h18M12 3c2.5 2.5 3.5 5.5 3.5 9s-1 6.5-3.5 9c-2.5-2.5-3.5-5.5-3.5-9s1-6.5 3.5-9Z" />
  ),
  mobile: (
    <>
      <Rect x="7" y="2" width="10" height="20" rx="2" />
      <Path d="M11 18h2" />
    </>
  ),
  copy: (
    <>
      <Rect x="9" y="9" width="11" height="11" rx="2" />
      <Path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </>
  ),
};

/**
 * A line icon on the brand's coral tile (owner screens; the web console's IconTile). `size` is in dp (callers pass
 * a width-following m.tx() value); without one it is 40dp at 360dp and follows the width.
 */
export function IconTile({ name, size: given }: { name: IconName; size?: number }) {
  const m = useMetrics();
  const size = given ?? m.tx(40);
  return (
    <View
      style={{
        width: size,
        height: size,
        borderRadius: tokens.radius.control,
        backgroundColor: color["accent-tint"],
        alignItems: "center",
        justifyContent: "center",
      }}
    >
      <Icon name={name} size={Math.round(size / 2)} tint={color["accent-text"]} />
    </View>
  );
}

/** `size` in dp (callers pass a width-following m.tx() value); without one it is 20dp at 360dp and follows the width. */
export function Icon({
  name,
  size: given,
  tint = color.ink,
}: {
  name: IconName;
  size?: number;
  tint?: string;
}) {
  const m = useMetrics();
  const size = given ?? m.tx(20);
  return (
    <Svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke={tint}
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      accessible={false}
      importantForAccessibility="no-hide-descendants"
    >
      {PATHS[name]}
    </Svg>
  );
}
