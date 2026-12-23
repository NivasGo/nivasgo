import type { RoomType } from "@nivasgo/api-client";
import { floorText, t, type Locale } from "@nivasgo/i18n";

/** "2 sharing · AC · Attached bathroom" / "3 sharing · Non-AC · Common bathroom" (design wording). */
export function roomTypeText(
  locale: Locale,
  r: Pick<RoomType, "sharing" | "ac" | "attached_bath"> &
    Partial<Pick<RoomType, "floors" | "shares_description">>,
): string {
  const sharing =
    r.sharing === 1 ? t(locale, "sharing.single") : t(locale, "sharing.n", { n: r.sharing });
  const ac = r.ac ? t(locale, "room.ac") : t(locale, "room.nonAc");
  const bath = r.attached_bath ? t(locale, "room.attachedBath") : t(locale, "room.commonBath");
  // Two room types that read the same at different rents also say which floor each is on (the API says when).
  const floor = r.shares_description && r.floors?.length ? [floorText(locale, r.floors)] : [];
  return [sharing, ac, bath, ...floor].join(" · ");
}

/** "per bed / month", or "per room / month" for a single room (nobody shares it). */
export const rentUnit = (locale: Locale, sharing: number): string =>
  t(locale, sharing === 1 ? "room.perRoom" : "room.perBed");
