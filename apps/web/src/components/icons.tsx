import type { ReactNode, SVGProps } from "react";

/**
 * Line icons (24 px grid, 2 px stroke, currentColor), drawn for NivasGo: property types, the home trust
 * strip, transit modes and listing facts. Decorative by default (aria-hidden); give the text next to them.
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
  | "crop"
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
  | "phone"
  | "chevron-right"
  | "chevron-down"
  | "plus"
  | "home"
  | "rupee"
  | "users"
  | "list"
  | "chart"
  | "star"
  | "menu"
  | "user"
  | "card"
  | "inbox"
  | "book"
  | "sidebar"
  | "copy"
  | "mobile"
  | "chevron-left";

const PATHS: Record<IconName, ReactNode> = {
  all: <path d="M4 4h7v7H4zM13 4h7v7h-7zM4 13h7v7H4zM13 13h7v7h-7z" />,
  pg: <path d="M3 18v-6h18v6M3 18v2M21 18v2M3 12V8a2 2 0 0 1 2-2h5a2 2 0 0 1 2 2v4" />,
  hostel: <path d="M4 3v18M20 3v18M4 9h16M4 15h16M8 6.5h5M8 12.5h5" />,
  coliving: (
    <>
      <path d="M5 11V8a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v3" />
      <path d="M3 13a2 2 0 0 1 4 0v2h10v-2a2 2 0 0 1 4 0v5H3zM5 18v2M19 18v2" />
    </>
  ),
  student_housing: (
    <path d="m3 9 9-5 9 5-9 5-9-5ZM7 11.5V16c0 1.5 2.2 3 5 3s5-1.5 5-3v-4.5M21 9v5" />
  ),
  shield: <path d="M12 3 5 6v5c0 4.5 3 8 7 10 4-2 7-5.5 7-10V6l-7-3Zm-3 9 2 2 4-4" />,
  refresh: (
    <path d="M20 11a8 8 0 0 0-14.5-4.5L4 8M4 4v4h4M4 13a8 8 0 0 0 14.5 4.5L20 16M20 20v-4h-4" />
  ),
  eye: (
    <>
      <path d="M2 12s3.5-7 10-7 10 7 10 7-3.5 7-10 7S2 12 2 12Z" />
      <circle cx="12" cy="12" r="3" />
    </>
  ),
  "tag-off": (
    <>
      <path d="M3 12V4a1 1 0 0 1 1-1h8l9 9-8 8-9-8Z" />
      <circle cx="7.5" cy="7.5" r="1.2" />
      <path d="M3 21 21 3" />
    </>
  ),
  search: (
    <>
      <circle cx="11" cy="11" r="7" />
      <path d="m20 20-3.5-3.5" />
    </>
  ),
  office: (
    <path d="M4 21V5a1 1 0 0 1 1-1h9a1 1 0 0 1 1 1v16M15 9h4a1 1 0 0 1 1 1v11M2 21h20M8 8h3M8 12h3M8 16h3" />
  ),
  college: <path d="m2 9 10-5 10 5-10 5L2 9Zm4 2.5V17c2 2 10 2 12 0v-5.5" />,
  metro: (
    <>
      <rect x="5" y="3" width="14" height="14" rx="3" />
      <path d="M5 11h14M8.5 14.5h.01M15.5 14.5h.01M8 21l1.5-4M16 21l-1.5-4" />
    </>
  ),
  railway: (
    <path d="M7 3h10a2 2 0 0 1 2 2v9a3 3 0 0 1-3 3H8a3 3 0 0 1-3-3V5a2 2 0 0 1 2-2ZM5 10h14M8 21l2-4M16 21l-2-4M9 7h6" />
  ),
  bus: (
    <>
      <rect x="4" y="3" width="16" height="15" rx="3" />
      <path d="M4 11h16M8 21v-3M16 21v-3M8 14.5h.01M16 14.5h.01" />
    </>
  ),
  meals: <path d="M7 3v8M5 3v5a2 2 0 0 0 4 0V3M7 11v10M17 21V3c-2 1-3 4-3 7h3" />,
  snow: <path d="M12 2v20M4.5 6.5l15 11M19.5 6.5l-15 11M9 4l3 2 3-2M9 20l3-2 3 2" />,
  fan: (
    <>
      <circle cx="12" cy="12" r="2" />
      <path d="M12 10c0-4 1-7 4-7s3 4-4 7ZM14 12c4 0 7 1 7 4s-4 3-7-4ZM12 14c0 4-1 7-4 7s-3-4 4-7ZM10 12c-4 0-7-1-7-4s4-3 7 4Z" />
    </>
  ),
  gate: <path d="M4 21V8l8-5 8 5v13M8 21v-8h8v8M12 13v8" />,
  crop: <path d="M6 2v14a2 2 0 0 0 2 2h14M18 22V8a2 2 0 0 0-2-2H2" />,
  camera: (
    <>
      <path d="M3 8h13l5-3v10l-5-3H3z" />
      <path d="M8 12v4M5 20h6" />
    </>
  ),
  warden: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.5-7 8-7s8 3 8 7M9 4.5 12 3l3 1.5" />
    </>
  ),
  pin: (
    <>
      <path d="M12 21s7-6 7-12a7 7 0 0 0-14 0c0 6 7 12 7 12Z" />
      <circle cx="12" cy="9" r="2.5" />
    </>
  ),
  bell: <path d="M6 16V11a6 6 0 0 1 12 0v5l2 2H4l2-2Zm4 4h4" />,
  bolt: <path d="M13 2 4 14h7l-1 8 9-12h-7l1-8Z" />,
  clock: (
    <>
      <circle cx="12" cy="12" r="9" />
      <path d="M12 7v5l3 2" />
    </>
  ),
  check: <path d="m5 12 4.5 4.5L19 7" />,
  phone: (
    <path d="M5 4h4l2 5-2.5 1.5a11 11 0 0 0 5 5L15 13l5 2v4a2 2 0 0 1-2 2A16 16 0 0 1 3 6a2 2 0 0 1 2-2Z" />
  ),
  "chevron-right": <path d="m9 6 6 6-6 6" />,
  "chevron-down": <path d="m6 9 6 6 6-6" />,
  plus: <path d="M12 5v14M5 12h14" />,
  alert: <path d="M12 3 2 20h20L12 3Zm0 7v4m0 3.5v.01" />,
  leaf: <path d="M5 19c0-9 6-14 15-14 0 9-5 15-14 15H5Zm0 0 8-8" />,
  drumstick: (
    <path d="M15.5 3a5.5 5.5 0 0 0-4.6 8.5L5 17.4a2 2 0 1 0 1.6 1.6l5.9-5.9A5.5 5.5 0 1 0 15.5 3Z" />
  ),
  calendar: (
    <>
      <rect x="3" y="5" width="18" height="16" rx="2" />
      <path d="M3 10h18M8 3v4M16 3v4" />
    </>
  ),
  wallet: <path d="M3 7a2 2 0 0 1 2-2h13v4M3 7v11a2 2 0 0 0 2 2h15V9H5a2 2 0 0 1-2-2Zm13 7h.01" />,
  door: <path d="M5 21V4a1 1 0 0 1 1-1h12a1 1 0 0 1 1 1v17M3 21h18M15 12h.01" />,
  home: <path d="M3 11 12 4l9 7M5 10v10h5v-6h4v6h5V10" />,
  rupee: <path d="M7 4h11M7 9h11M7 4h3a5 5 0 0 1 0 10H7l8 7" />,
  users: (
    <>
      <circle cx="9" cy="8" r="3.5" />
      <path d="M2.5 20c0-3.6 2.9-6 6.5-6s6.5 2.4 6.5 6M16 4.5a3.5 3.5 0 0 1 0 7M18 14c2 .6 3.5 2.8 3.5 6" />
    </>
  ),
  list: <path d="M9 6h11M9 12h11M9 18h11M4 6h.01M4 12h.01M4 18h.01" />,
  chart: <path d="M4 20V4M4 20h16M8 16v-4M12 16V8M16 16v-6" />,
  star: <path d="m12 3 2.8 5.7 6.2.9-4.5 4.4 1 6.2L12 17.3 6.5 20.2l1-6.2L3 9.6l6.2-.9L12 3Z" />,
  menu: <path d="M4 6h16M4 12h16M4 18h16" />,
  user: (
    <>
      <circle cx="12" cy="8" r="4" />
      <path d="M4 21c0-4 3.5-7 8-7s8 3 8 7" />
    </>
  ),
  card: (
    <>
      <rect x="3" y="5" width="18" height="14" rx="2" />
      <path d="M3 10h18M7 15h4" />
    </>
  ),
  inbox: <path d="M3 13h5l1.5 3h5l1.5-3h5M5 5h14l2 8v6H3v-6l2-8Z" />,
  book: <path d="M5 4h11a3 3 0 0 1 3 3v13H8a3 3 0 0 1-3-3V4Zm0 13a3 3 0 0 1 3-3h11M9 8h6" />,
  mobile: (
    <>
      <rect x="7" y="2" width="10" height="20" rx="2" />
      <path d="M11 18h2" />
    </>
  ),
  "chevron-left": <path d="m15 6-6 6 6 6" />,
  copy: (
    <>
      <rect x="9" y="9" width="11" height="11" rx="2" />
      <path d="M5 15V6a2 2 0 0 1 2-2h9" />
    </>
  ),
  sidebar: (
    <>
      <rect x="3" y="4" width="18" height="16" rx="2" />
      <path d="M9 4v16" />
    </>
  ),
};

export function Icon({
  name,
  size = 20,
  title,
  ...rest
}: { name: IconName; size?: number; title?: string } & Omit<SVGProps<SVGSVGElement>, "name">) {
  return (
    <svg
      width={size}
      height={size}
      viewBox="0 0 24 24"
      fill="none"
      stroke="currentColor"
      strokeWidth={2}
      strokeLinecap="round"
      strokeLinejoin="round"
      aria-hidden={title ? undefined : true}
      role={title ? "img" : undefined}
      {...rest}
    >
      {title && <title>{title}</title>}
      {PATHS[name]}
    </svg>
  );
}
