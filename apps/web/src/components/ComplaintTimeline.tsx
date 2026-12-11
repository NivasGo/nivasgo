import type { Complaint, ComplaintEvent } from "@nivasgo/api-client";
import { formatDayMonth, formatTime, t, type Locale } from "@nivasgo/i18n";

/** A complaint's timeline (docs/adr/0032 §4): status, who (role; owners and wardens also see the name), the note. */
export function ComplaintTimeline({
  locale,
  events,
  viewer,
}: {
  locale: Locale;
  events: ComplaintEvent[];
  viewer: "resident" | "team";
}) {
  return (
    <ol className="flex flex-col">
      {events.map((e, i) => {
        const role =
          e.by_role === "resident"
            ? t(locale, viewer === "resident" ? "cp.by.resident" : "cp.by.residentOwnerView")
            : t(locale, `cp.by.${e.by_role}`);
        return (
          <li key={i} className="flex gap-3 border-l-2 border-line py-2 pl-4">
            <div className="flex min-w-0 flex-col gap-1">
              <p className="font-semibold">{t(locale, `cp.status.${e.status}`)}</p>
              <p className="text-small text-ink-muted tabular-nums">
                {e.by_name ? t(locale, "cp.byName", { name: e.by_name, role }) : role} ·{" "}
                {formatDayMonth(locale, e.at)}, {formatTime(new Date(e.at))}
              </p>
              {e.note && <p className="break-words">{e.note}</p>}
            </div>
          </li>
        );
      })}
    </ol>
  );
}

/** How long a complaint has been open, in words. */
export function openFor(locale: Locale, days: number): string {
  if (days <= 0) return t(locale, "cp.openToday");
  if (days === 1) return t(locale, "cp.openForOne");
  return t(locale, "cp.openFor", { days });
}

/** Where it is: room and bed; owners and wardens also see the resident's first name (never staff). */
export function whereText(locale: Locale, c: Complaint): string {
  return c.resident_first_name
    ? t(locale, "cp.whereWho", { room: c.room, bed: c.bed, name: c.resident_first_name })
    : t(locale, "cp.where", { room: c.room, bed: c.bed });
}

export function statusTone(status: Complaint["status"]) {
  if (status === "resolved" || status === "closed") return "available" as const;
  if (status === "open" || status === "reopened") return "issue" as const;
  return "pending" as const;
}
