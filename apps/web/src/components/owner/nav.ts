import type { MessageKey } from "@nivasgo/i18n";
import type { IconName } from "@/components/icons";

/** A page of the owner console (the menu item that shows as current). */
export type OwnerSection =
  | "dashboard"
  | "tasks"
  | "complaints"
  | "beds"
  | "requests"
  | "residents"
  | "payments"
  | "upiConfirm"
  | "paymentSettings"
  | "book"
  | "staff"
  | "listing"
  | "reviews"
  | "rooms"
  | "compliance"
  | "addProperty"
  | "reports"
  | "billing"
  | "account"
  | "money"
  | "more";

/** Who sees an item: every operator role, owners and wardens ("manage"), or owners only. */
type Access = "all" | "manage" | "owner";

export type NavItem = {
  id: OwnerSection;
  href: string;
  label: MessageKey;
  icon: IconName;
  access: Access;
};

export type NavGroup = { id: string; label: MessageKey; items: NavItem[] };

/**
 * The owner console menu, grouped (Srini, 2026-12-07; docs/design/README.md "Owner console navigation"):
 * a sidebar from 768px (icons only on tablets until opened), and on phones a bottom bar with More for the rest.
 * Wardens see the manage items (no Staff & logins, Reports, Plan & billing, Add property); staff see Tasks,
 * Complaints, Bed map and Account only.
 */
export const NAV_GROUPS: NavGroup[] = [
  {
    id: "daily",
    label: "oc.group.daily",
    items: [
      {
        id: "dashboard",
        href: "/owner",
        label: "oc.nav.dashboard",
        icon: "home",
        access: "manage",
      },
      // Every operator role: staff see the tasks assigned to them (docs/adr/0032 §3).
      { id: "tasks", href: "/owner/tasks", label: "oc.nav.tasks", icon: "list", access: "all" },
      // Every operator role: staff see the complaints assigned to them, room and bed only (docs/adr/0032 §4).
      {
        id: "complaints",
        href: "/owner/complaints",
        label: "oc.nav.complaints",
        icon: "alert",
        access: "all",
      },
    ],
  },
  {
    id: "money",
    label: "oc.group.money",
    items: [
      {
        id: "payments",
        href: "/owner/payments",
        label: "payments",
        icon: "wallet",
        access: "manage",
      },
      // Pay by UPI (ADR 0034): payments to confirm for owners and wardens; the settings for owners only.
      {
        id: "upiConfirm",
        href: "/owner/payments/upi",
        label: "uo.nav.confirm",
        icon: "rupee",
        access: "manage",
      },
      {
        id: "paymentSettings",
        href: "/owner/payments/settings",
        label: "uo.nav.settings",
        icon: "card",
        access: "owner",
      },
      { id: "book", href: "/owner/book", label: "oc.nav.book", icon: "book", access: "manage" },
      {
        id: "reports",
        href: "/owner/reports",
        label: "oc.nav.reports",
        icon: "chart",
        access: "owner",
      },
    ],
  },
  {
    id: "residents",
    label: "oc.group.residents",
    items: [
      // Requests first (Srini, 2026-12-07): with a badge for the requests waiting for an answer.
      {
        id: "requests",
        href: "/owner/requests",
        label: "owner.requestsTitle",
        icon: "inbox",
        access: "manage",
      },
      {
        id: "residents",
        href: "/owner/residents",
        label: "oc.nav.residents",
        icon: "users",
        access: "manage",
      },
      { id: "beds", href: "/owner/beds", label: "oc.nav.beds", icon: "pg", access: "all" },
    ],
  },
  {
    id: "property",
    label: "oc.group.property",
    items: [
      { id: "rooms", href: "/owner/rooms", label: "oc.nav.rooms", icon: "door", access: "manage" },
      {
        id: "listing",
        href: "/owner/listing",
        label: "oc.nav.listing",
        icon: "camera",
        access: "manage",
      },
      {
        id: "reviews",
        href: "/owner/reviews",
        label: "oc.nav.reviews",
        icon: "star",
        access: "manage",
      },
      {
        id: "compliance",
        href: "/owner/compliance",
        label: "oc.nav.compliance",
        icon: "shield",
        access: "manage",
      },
      {
        id: "addProperty",
        href: "/owner/properties/new",
        label: "oc.addProperty",
        icon: "plus",
        access: "owner",
      },
    ],
  },
  {
    id: "team",
    label: "oc.group.team",
    items: [
      // Staff (people, salaries) and Team (logins) on one page (Srini, 2026-12-07); /owner/team redirects.
      {
        id: "staff",
        href: "/owner/staff",
        label: "oc.nav.staffLogins",
        icon: "warden",
        access: "owner",
      },
      {
        id: "billing",
        href: "/owner/billing",
        label: "oc.nav.billing",
        icon: "card",
        access: "owner",
      },
      // Every operator role: contact details, password and authenticator, inside the console (not /account).
      {
        id: "account",
        href: "/owner/account",
        label: "account.title",
        icon: "user",
        access: "all",
      },
    ],
  },
];

type Who = { isOwner: boolean; canManage: boolean };

function allowed(item: NavItem, who: Who): boolean {
  return item.access === "owner" ? who.isOwner : item.access === "manage" ? who.canManage : true;
}

/** The groups and items this person may open; a group with nothing left is dropped. */
export function navGroupsFor(who: Who): NavGroup[] {
  return NAV_GROUPS.map((g) => ({ ...g, items: g.items.filter((i) => allowed(i, who)) })).filter(
    (g) => g.items.length > 0,
  );
}

/** Which group a page belongs to (the Money hub and More belong to none). */
function groupOf(section: OwnerSection | undefined): string | undefined {
  return NAV_GROUPS.find((g) => g.items.some((i) => i.id === section))?.id;
}

export type BottomItem = {
  id: string;
  href: string;
  label: MessageKey;
  icon: IconName;
  current: boolean;
};

/**
 * The phone bottom bar. Owners and wardens: Today · Money · Residents · Tasks · More. Staff (no Today, no money,
 * no residents): Bed map · Tasks · Complaints · Account, so nothing hides behind More.
 */
export function bottomNavFor(who: Who, active: OwnerSection | undefined): BottomItem[] {
  if (!who.canManage) {
    return (["beds", "tasks", "complaints", "account"] as const).map((id) => {
      const item = NAV_GROUPS.flatMap((g) => g.items).find((i) => i.id === id)!;
      return { id, href: item.href, label: item.label, icon: item.icon, current: active === id };
    });
  }
  const group = groupOf(active);
  const today = active === "dashboard";
  const money = active === "money" || group === "money";
  // Residents holds Requests and the bed map too (they open from it on phones).
  const residents = group === "residents";
  const tasks = active === "tasks";
  return [
    { id: "dashboard", href: "/owner", label: "oc.nav.dashboard", icon: "home", current: today },
    { id: "money", href: "/owner/money", label: "oc.nav.money", icon: "rupee", current: money },
    {
      id: "residents",
      href: "/owner/residents",
      label: "oc.tab.residents",
      icon: "users",
      current: residents,
    },
    { id: "tasks", href: "/owner/tasks", label: "oc.nav.tasks", icon: "list", current: tasks },
    {
      id: "more",
      href: "/owner/more",
      label: "oc.nav.more",
      icon: "menu",
      current: active !== undefined && !today && !money && !residents && !tasks,
    },
  ];
}
