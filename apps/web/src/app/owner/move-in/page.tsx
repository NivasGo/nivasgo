import { ownerRequests, propertyBedMap } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { WEB_SESSION, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import { redirect } from "next/navigation";
import { MoveInForm, type BedOption, type BookingOption } from "@/components/owner/MoveInForm";
import { OwnerShell } from "@/components/owner/OwnerShell";
import { Alert, PageHeader } from "@/components/owner/ui";
import { mobileLoginEnabled } from "@/lib/auth-options";
import { getLocale } from "@/lib/locale";
import { ownerContext } from "@/lib/owner";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  return { title: t(locale, "oc.action.moveIn"), robots: { index: false, follow: false } };
}

export default async function MoveInPage({
  searchParams,
}: {
  searchParams: Promise<{ bed?: string }>;
}) {
  const locale = await getLocale();
  const ctx = await ownerContext("/owner/move-in");
  if (!ctx.canManage) redirect("/owner/beds");
  const { bed } = await searchParams;
  const p = ctx.property;
  const client = await sessionClient(WEB_SESSION);
  const smsConsent = await mobileLoginEnabled();
  const [{ data: map }, { data: reqs }] = p
    ? await Promise.all([
        propertyBedMap({ client, path: { property_id: p.id } }),
        ownerRequests({ client, query: { state: "open", property_id: p.id, limit: 100 } }),
      ])
    : [{ data: undefined }, { data: undefined }];
  const beds: BedOption[] = [];
  for (const room of map?.rooms ?? []) {
    for (const b of room.beds) {
      if (b.status === "available") {
        beds.push({
          bedId: b.bed_id,
          label: t(locale, "oc.room", { label: `${room.label} ${b.label}` }),
          rentPaise: room.monthly_rent_paise,
          depositPaise: room.deposit_paise,
        });
      }
    }
  }
  const bookings: BookingOption[] = (reqs?.items ?? [])
    .filter((r) => r.kind === "booking" && r.status === "confirmed" && r.bed_id)
    .map((r) => ({
      bookingId: r.id,
      bedId: r.bed_id ?? "",
      bedLabel: r.bed
        ? t(locale, "oc.room", { label: `${r.bed.room_label} ${r.bed.bed_label}` })
        : "",
      firstName: r.tenant_first_name,
      // The full name the tenant shared with the owner (given once the booking is accepted).
      fullName: r.tenant_full_name ?? r.tenant_first_name,
      occupation: r.occupation,
      employer: r.employer_or_institute,
      rentPaise: r.rent_paise ?? 0,
      depositPaise: r.deposit_paise ?? null,
    }))
    .filter((b) => b.bedId);

  return (
    <OwnerShell ctx={ctx} locale={locale} active="residents">
      <PageHeader title={t(locale, "oc.action.moveIn")} sub={p?.name} />
      {!p || !map ? (
        <Alert tone="error">{t(locale, "search.error")}</Alert>
      ) : (
        <MoveInForm
          locale={locale}
          propertyId={p.id}
          gender={p.gender_policy as "boys" | "girls" | "coed"}
          beds={beds}
          bookings={bookings}
          initialBed={bed}
          smsConsent={smsConsent}
        />
      )}
    </OwnerShell>
  );
}
