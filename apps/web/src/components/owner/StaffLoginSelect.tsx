import type { StaffLogin } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";
import { input } from "@/components/owner/ui";

/**
 * The app login a staff member uses (follow-up 3): one of the operator's warden or staff logins from Team, or
 * none. Posts `user_id` ("" = none); the API and the database (migration 055) accept only that operator's.
 */
export function StaffLoginSelect({
  locale,
  logins,
  value,
  valueName,
}: {
  locale: Locale;
  logins: StaffLogin[];
  value?: string | null;
  /** The linked login's name, kept as an option if its grant has since been revoked (saving keeps the link). */
  valueName?: string | null;
}) {
  const missing = value && !logins.some((l) => l.user_id === value);
  return (
    <label className="flex flex-col gap-1">
      <span className="font-medium">{t(locale, "staff.login")}</span>
      <select name="user_id" defaultValue={value ?? ""} className={input}>
        <option value="">{t(locale, "staff.login.none")}</option>
        {missing && <option value={value}>{valueName ?? t(locale, "role.staff")}</option>}
        {logins.map((l) => (
          <option key={l.user_id} value={l.user_id}>
            {t(locale, "staff.login.option", {
              name: l.name ?? t(locale, `role.${l.role}`),
              role: t(locale, `role.${l.role}`),
            })}
          </option>
        ))}
      </select>
      <span className="text-small text-ink-muted">{t(locale, "staff.login.help")}</span>
    </label>
  );
}
