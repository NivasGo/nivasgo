import type { RoomType } from "@nivasgo/api-client";
import { floorText, t, type Locale } from "@nivasgo/i18n";

/** "2 sharing · AC · attached bathroom" / "3 sharing · non-AC · common bathroom" (design wording). */
export function roomTypeText(
  locale: Locale,
  r: Pick<RoomType, "sharing" | "ac" | "attached_bath"> &
    Partial<Pick<RoomType, "floors" | "shares_description">>,
): string {
  const sharing =
    r.sharing === 1 ? t(locale, "sharing.single") : t(locale, "sharing.n", { n: r.sharing });
  const ac = r.ac ? t(locale, "room.ac") : t(locale, "room.nonAc");
  const bath = r.attached_bath ? t(locale, "room.attachedBath") : t(locale, "room.commonBath");
  // English mid-sentence words start lower-case ("non-AC", "attached bathroom"); "AC" stays.
  const mid = (s: string) =>
    locale === "en" && s !== "AC" ? s.charAt(0).toLowerCase() + s.slice(1) : s;
  // Two room types that read the same at different rents also say which floor each is on (the API says when).
  const floor = r.shares_description && r.floors?.length ? [floorText(locale, r.floors)] : [];
  return [sharing, mid(ac), mid(bath), ...floor].join(" · ");
}
