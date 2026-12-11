import { smsUsage } from "@nivasgo/api-client";
import { formatDate, t } from "@nivasgo/i18n";
import { AdminShell } from "@/components/AdminShell";
import { Card } from "@/components/ui";
import { adminPage } from "@/lib/admin";

const DAYS = 14;

/** ₹0.25, ₹1, ₹12.50: SMS cost in paise, exact (formatPaise rounds to whole rupees). Display only. */
function rupees(paise: number): string {
  return new Intl.NumberFormat("en-IN", {
    style: "currency",
    currency: "INR",
    minimumFractionDigits: paise % 100 === 0 ? 0 : 2,
    maximumFractionDigits: 2,
  }).format(paise / 100);
}

/**
 * SMS sent per day (IST) and per message, with what they cost (SMS_COST_PAISE, default ₹0.25). Counts
 * only: no numbers, no text. Shows whether password login is cutting the cost of codes.
 */
export default async function SmsUsagePage() {
  const { user, locale, client } = await adminPage("/sms-usage");
  const { data } = await smsUsage({ client, query: { days: DAYS } });

  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/sms-usage"
      title={t(locale, "admin.sms.title")}
    >
      {!data ? (
        <p role="alert">{t(locale, "search.error")}</p>
      ) : (
        <>
          <p className="text-small text-ink-muted">
            {t(locale, "admin.sms.help", { price: rupees(data.cost_per_sms_paise) })}
          </p>
          <p className="type-h3 tabular-nums">
            {t(locale, "admin.sms.total", {
              count: data.count.toLocaleString("en-IN"),
              days: DAYS,
              cost: rupees(data.cost_paise),
            })}
          </p>
          {data.days.length === 0 && <p>{t(locale, "admin.sms.none", { days: DAYS })}</p>}
          <div className="flex flex-col gap-3">
            {data.days.map((d) => (
              <Card key={d.day}>
                <h2 className="font-semibold tabular-nums">
                  {t(locale, "admin.sms.day", {
                    day: formatDate(locale, new Date(`${d.day}T12:00:00+05:30`)),
                    count: d.count.toLocaleString("en-IN"),
                    cost: rupees(d.cost_paise),
                  })}
                </h2>
                <table className="w-full text-small">
                  <thead>
                    <tr className="text-left text-ink-muted">
                      <th scope="col" className="py-1 pr-3 font-medium">
                        {t(locale, "admin.sms.message")}
                      </th>
                      <th scope="col" className="py-1 pr-3 text-right font-medium">
                        {t(locale, "admin.sms.count")}
                      </th>
                      <th scope="col" className="py-1 text-right font-medium">
                        {t(locale, "admin.sms.cost")}
                      </th>
                    </tr>
                  </thead>
                  <tbody>
                    {d.by_template.map((row) => (
                      <tr key={row.event_key} className="border-t border-line">
                        <td className="break-all py-2 pr-3 font-mono">{row.event_key}</td>
                        <td className="py-2 pr-3 text-right tabular-nums">{row.count}</td>
                        <td className="py-2 text-right tabular-nums">{rupees(row.cost_paise)}</td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </Card>
            ))}
          </div>
        </>
      )}
    </AdminShell>
  );
}
