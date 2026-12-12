import type { AuthorityRequest } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";
import { when } from "@/components/ui";

/** "1 of 2 approvals", "Open until Thu, 3 Dec, 6:00 PM", "Expired 28 Nov", "Rejected"… with a reason. */
export function RequestStatus({ locale, r }: { locale: Locale; r: AuthorityRequest }) {
  const [text, tone] =
    r.status === "requested"
      ? [t(locale, "authp.status.waiting", { n: r.approvals }), "bg-warn-bg text-warn-text"]
      : r.access_open
        ? [
            t(locale, "authp.status.open", { until: when(locale, r.access_expires_at) }),
            "bg-surface-subtle text-ink-hover",
          ]
        : [
            t(locale, `authp.status.${r.status === "approved" ? "expired" : r.status}`, {
              when: when(locale, r.closed_at ?? r.access_expires_at),
            }),
            "bg-surface-subtle text-ink-muted",
          ];
  return <span className={`rounded-chip px-3 py-1 text-small ${tone}`}>{text}</span>;
}
