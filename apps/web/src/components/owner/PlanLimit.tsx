import type { PlanLimitState } from "@nivasgo/api-client";
import { errorMessage, formatDayMonth, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { btn } from "@/components/owner/ui";

// Plan limits (docs/adr/0031 §11): only additions beyond a limit are refused; nothing existing is locked.

type LimitKey = PlanLimitState["limit"];
const KEYS: readonly LimitKey[] = ["properties", "beds", "team"];
const PLANS = "/owner/billing#plans";
const box = "flex flex-col gap-2 rounded-card bg-warn-bg px-3 py-3 text-warn-text";

/** "plan_limit_beds" -> "beds"; null for any other code. */
export function planLimitKey(code: string): LimitKey | null {
  const key = code.replace(/^plan_limit_/, "") as LimitKey;
  return code.startsWith("plan_limit_") && KEYS.includes(key) ? key : null;
}

const what = (locale: Locale, key: LimitKey) => t(locale, `plan.limit.name.${key}` as MessageKey);

/**
 * A refused addition: the reason with the limit and the count, then "See plans" for the owner, or "Ask the
 * owner to upgrade the plan" for a warden (who can't change the plan).
 */
export function PlanLimitRefusal({
  locale,
  code,
  counts,
  isOwner,
}: {
  locale: Locale;
  code: string;
  counts?: Record<string, number>;
  isOwner: boolean;
}) {
  const key = planLimitKey(code);
  if (!key) return null;
  const text =
    counts?.limit != null && counts.current != null
      ? t(locale, "plan.limit.reached", {
          what: what(locale, key),
          limit: counts.limit,
          current: counts.current,
        }) + (isOwner ? ` ${t(locale, "plan.limit.chooseBigger")}` : "")
      : errorMessage(locale, code);
  return (
    <div role="alert" className={box}>
      <p>{text}</p>
      {isOwner ? (
        <Link href={PLANS} className={`${btn.primary} self-start`}>
          {t(locale, "plan.limit.seePlans")}
        </Link>
      ) : (
        <p className="font-semibold">{t(locale, "plan.limit.askOwner")}</p>
      )}
    </div>
  );
}

/**
 * Owners over a limit (from before enforcement, or after a plan change): what the plan allows, what they have,
 * and the day additions beyond it stop (or that they have stopped). Today and Plan & billing.
 */
export function PlanLimitBanner({
  locale,
  limits,
  upgrade = true,
}: {
  locale: Locale;
  limits: PlanLimitState[];
  upgrade?: boolean;
}) {
  const over = limits.filter((l) => l.over && l.allowed != null);
  if (over.length === 0) return null;
  return (
    <div role="status" className={box}>
      <p className="font-semibold">{t(locale, "plan.banner.title")}</p>
      <ul className="flex flex-col gap-1">
        {over.map((l) => (
          <li key={l.limit}>
            {l.blocked || !l.blocked_from
              ? t(locale, "plan.banner.lineBlocked", {
                  what: what(locale, l.limit),
                  allowed: l.allowed ?? 0,
                  have: l.have,
                })
              : t(locale, "plan.banner.line", {
                  what: what(locale, l.limit),
                  allowed: l.allowed ?? 0,
                  have: l.have,
                  date: formatDayMonth(l.blocked_from),
                })}
          </li>
        ))}
      </ul>
      {upgrade && (
        <Link href={PLANS} className={`${btn.primary} self-start`}>
          {t(locale, "plan.banner.upgrade")}
        </Link>
      )}
    </div>
  );
}
