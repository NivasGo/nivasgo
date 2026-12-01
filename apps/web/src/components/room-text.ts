import type { RoomType } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";

/** "2 sharing · AC · attached bathroom" / "3 sharing · non-AC · common bathroom" (design wording). */
export function roomTypeText(
  locale: Locale,
  r: Pick<RoomType, "sharing" | "ac" | "attached_bath">,
): string {
  const sharing =
    r.sharing === 1 ? t(locale, "sharing.single") : t(locale, "sharing.n", { n: r.sharing });
  const ac = r.ac ? t(locale, "room.ac") : t(locale, "room.nonAc");
  const bath = r.attached_bath ? t(locale, "room.attachedBath") : t(locale, "room.commonBath");
  // English mid-sentence words start lower-case ("non-AC", "attached bathroom"); "AC" stays.
  const mid = (s: string) =>
    locale === "en" && s !== "AC" ? s.charAt(0).toLowerCase() + s.slice(1) : s;
  return [sharing, mid(ac), mid(bath)].join(" · ");
}
