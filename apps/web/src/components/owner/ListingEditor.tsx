"use client";

import type {
  LocalitySummary,
  OwnerTransitPoint,
  Photo,
  PropertySettings,
  VisitHours,
} from "@nivasgo/api-client";
import { errorMessage, formatDistance, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { useRouter } from "next/navigation";
import { useCallback, useMemo, useState, useTransition } from "react";
import { geocodeAction, ownerOp } from "@/app/owner/actions";
import { AddPhotos, EditPhotoButton } from "@/components/owner/PhotoActions";
import { Alert, Card, PrefixedInput, btn, input } from "@/components/owner/ui";
import { KINDS, type Kind } from "@/lib/kinds";
import { photoSrcSet } from "@/lib/photo-sizes";
import { MapCanvas, type MapPin } from "@/components/MapCanvas";
import { ResendLink } from "@/components/auth/VerifyEmailBanner";

const AMENITIES = [
  "wifi",
  "washing_machine",
  "laundry_service",
  "housekeeping",
  "power_backup",
  "ro_water",
  "hot_water",
  "cctv",
  "biometric_entry",
  "security_guard",
  "study_table",
  "wardrobe",
  "two_wheeler_parking",
  "car_parking",
  "lift",
  "gym",
  "tv_lounge",
  "fridge",
] as const;
const RULES = [
  "no_cooking_in_rooms",
  "no_smoking",
  "no_alcohol",
  "id_required",
  "no_overnight_guests",
  "no_pets",
] as const;
const MEALS = ["breakfast", "lunch", "dinner"] as const;
const DAYS = ["mon", "tue", "wed", "thu", "fri", "sat", "sun"] as const;
// Electricity has its own terms (included / metered / fixed), so it is not in this list.
const INCLUDES = ["food", "wifi", "housekeeping", "water", "laundry"] as const;
const ELECTRICITY = ["included", "metered", "fixed"] as const;
type Menu = Partial<
  Record<(typeof DAYS)[number], Partial<Record<(typeof MEALS)[number], string | null>>>
>;

/** Listing & photos (docs/design/screens/owner/ListingEditor.dc.html). */
export function ListingEditor({
  locale,
  s,
  photos,
  hours,
  transit,
  localities,
  isOwner,
  mapsProvider,
  mapsKey,
}: {
  locale: Locale;
  s: PropertySettings;
  photos: Photo[];
  hours: VisitHours;
  transit: OwnerTransitPoint[];
  localities: LocalitySummary[];
  isOwner: boolean;
  /** Browser map vendor and key, read on the server by the page (as MapView does). */
  mapsProvider: string;
  mapsKey: string;
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const [f, setF] = useState({
    name: s.name,
    kind: s.kind,
    gender_policy: s.gender_policy,
    description: s.description ?? "",
    address: s.address,
    locality_slug: s.locality_slug,
    food_included: s.food_included,
    veg_only: s.veg_only,
    meals: s.meals,
    amenities: s.amenities,
    house_rules: s.house_rules,
    gate_closes_at: s.gate_closes_at?.slice(0, 5) ?? "",
    visitors_until: s.visitors_until?.slice(0, 5) ?? "",
    visitors_from: s.visitors_from?.slice(0, 5) ?? "",
    warden_on_site: s.warden_on_site,
    electricity: s.electricity,
    electricity_fixed: s.electricity_fixed_paise ? String(s.electricity_fixed_paise / 100) : "",
    electricity_unit: s.electricity_unit_paise ? String(s.electricity_unit_paise / 100) : "",
    notice_days: String(s.notice_days),
    operating_since: s.operating_since ? String(s.operating_since) : "",
    manager_display_name: s.manager_display_name ?? "",
    rent_includes: s.rent_includes,
    booking_amount: String(s.booking_amount_paise / 100),
    contact_phone: s.contact_phone?.replace(/^\+91/, "") ?? "",
    video_visits: s.video_visits,
  });
  const [menu, setMenu] = useState<Menu>((s.food_menu as Menu | null) ?? {});
  const [slots, setSlots] = useState(
    hours.hours.map((h) => ({ ...h, starts: h.starts.slice(0, 5), ends: h.ends.slice(0, 5) })),
  );
  const [pins, setPins] = useState<{ name: string; lat: number; lng: number }[] | null>(null);
  const [pin, setPin] = useState<{ lat: number; lng: number } | null>(null);
  const [msg, setMsg] = useState<{ ok: boolean; text: string } | null>(null);
  // The owner's own pin and the address matches (index 0 is the current pin when there is one).
  const current = s.location ?? null;
  const mapPins = useMemo<MapPin[]>(
    () => [
      ...(current ? [{ ...current, label: t(locale, "oc.le.pinCurrent"), selected: !pin }] : []),
      ...(pins ?? []).map((p) => ({
        lat: p.lat,
        lng: p.lng,
        label: p.name,
        selected: pin?.lat === p.lat && pin?.lng === p.lng,
      })),
    ],
    [current, pin, pins, locale],
  );
  const pickPin = useCallback(
    (i: number) => {
      const c = pins?.[current ? i - 1 : i];
      if (c) setPin({ lat: c.lat, lng: c.lng });
    },
    [pins, current],
  );
  const [pending, start] = useTransition();
  const toggle = <T extends string>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const save = () =>
    start(async () => {
      setMsg(null);
      const phone = f.contact_phone.replace(/\D/g, "");
      const body = {
        name: f.name.trim(),
        kind: f.kind as Kind,
        gender_policy: f.gender_policy as "boys" | "girls" | "coed",
        description: f.description.trim() || null,
        address: f.address.trim(),
        locality_slug: f.locality_slug,
        food_included: f.food_included,
        veg_only: f.veg_only,
        meals: f.meals as ("breakfast" | "lunch" | "dinner")[],
        food_menu: f.food_included ? menu : null,
        amenities: f.amenities as never,
        house_rules: f.house_rules as never,
        gate_closes_at: f.gate_closes_at || null,
        visitors_until: f.visitors_until || null,
        visitors_from: f.visitors_from || null,
        warden_on_site: f.warden_on_site,
        electricity: f.electricity,
        electricity_fixed_paise:
          f.electricity === "fixed" ? Math.round(Number(f.electricity_fixed || 0) * 100) : null,
        electricity_unit_paise:
          f.electricity === "metered" && f.electricity_unit
            ? Math.round(Number(f.electricity_unit) * 100)
            : null,
        notice_days: Number(f.notice_days || 30),
        operating_since: f.operating_since ? Number(f.operating_since) : null,
        manager_display_name: f.manager_display_name.trim() || null,
        rent_includes: f.rent_includes.filter((x) => x !== "electricity") as never,
        booking_amount_paise: Math.round(Number(f.booking_amount || 0) * 100),
        contact_phone: phone ? `+91${phone}` : null,
        video_visits: f.video_visits,
        ...(pin ? { lat: pin.lat, lng: pin.lng } : {}),
      };
      const r = await ownerOp({ op: "edit_property", propertyId: s.id, body });
      if (!r.ok) {
        setMsg({ ok: false, text: errorMessage(locale, r.code) });
        return;
      }
      const h = await ownerOp({
        op: "visit_hours",
        propertyId: s.id,
        hours: slots
          .filter((x) => x.starts && x.ends)
          .map((x) => ({ weekday: x.weekday, starts: x.starts, ends: x.ends })),
      });
      setMsg(
        h.ok
          ? { ok: true, text: tr("oc.le.saved") }
          : { ok: false, text: errorMessage(locale, h.code) },
      );
      router.refresh();
    });

  const photoOp = (op: Parameters<typeof ownerOp>[0]) =>
    start(async () => {
      const r = await ownerOp(op);
      if (!r.ok) setMsg({ ok: false, text: errorMessage(locale, r.code) });
      router.refresh();
    });
  const reorder = (from: number, to: number) =>
    start(async () => {
      const order = [...photos];
      const [moved] = order.splice(from, 1);
      if (!moved) return;
      order.splice(to, 0, moved);
      for (const [i, ph] of order.entries())
        await ownerOp({ op: "photo", photoId: ph.id, sortOrder: i });
      router.refresh();
    });

  const quality = [
    [
      "oc.q.photos",
      photos.filter((p) => p.label === "room" && p.status === "approved").length >= 2,
    ],
    ["oc.q.bathroom", photos.some((p) => p.label === "bathroom")],
    [
      "oc.q.food",
      !f.food_included || (photos.some((p) => p.label === "food") && Object.keys(menu).length >= 5),
    ],
    ["oc.q.rules", f.house_rules.length > 0],
    ["oc.q.hours", slots.length > 0],
    ["oc.q.description", f.description.trim().length >= 40],
    ["oc.q.location", s.has_location || !!pin],
  ] as const;
  const score = Math.round((100 * quality.filter(([, ok]) => ok).length) / quality.length);
  const lbl = "flex flex-col gap-1";
  const check = "flex min-h-11 items-center gap-2";
  const tileBtn =
    "inline-flex min-h-11 items-center justify-center rounded-control border border-line-input bg-surface px-2 text-small leading-tight disabled:opacity-40";

  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <Card title={tr("oc.le.photos", { count: photos.length })}>
          <p className="text-small text-ink-muted">{tr("oc.le.photosHelp")}</p>
          {photos.some((p) => p.edit?.has_master && !p.edit.crop_checked) && (
            <div className="flex flex-col gap-2 rounded-card bg-warn-bg p-4 text-warn-text">
              <p className="font-semibold">{tr("pe.fit.title")}</p>
              <p className="text-small">{tr("pe.fit.why")}</p>
              <Link href="/owner/listing/check-crops" className={`${btn.primary} self-start`}>
                {tr("pe.fit.cta")}
              </Link>
            </div>
          )}
          <AddPhotos propertyId={s.id} locale={locale} coverId={photos[0]?.id} />
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {photos.map((ph, i) => (
              <li key={ph.id} className="flex flex-col gap-1 rounded-card border border-line p-2">
                <div className="relative aspect-[4/3] overflow-hidden rounded-control bg-surface-subtle">
                  {ph.url && (
                    // eslint-disable-next-line @next/next/no-img-element -- CDN or short-lived preview
                    <img
                      src={ph.card_url ?? ph.url}
                      srcSet={ph.url ? photoSrcSet({ ...ph, url: ph.url }) : undefined}
                      sizes="(min-width: 1024px) 12rem, (min-width: 640px) 30vw, 50vw"
                      alt={tr(`photo.label.${ph.label}` as MessageKey)}
                      className="size-full object-cover"
                    />
                  )}
                  {i === 0 && (
                    <span className="absolute left-1 top-1 rounded bg-surface px-1.5 text-label">
                      {tr("oc.le.cover")}
                    </span>
                  )}
                </div>
                <PhotoNotes photo={ph} locale={locale} />
                <span
                  className={`text-small ${ph.status === "approved" ? "text-available" : ph.status === "rejected" ? "text-danger" : "text-warn-text"}`}
                >
                  {ph.status === "rejected"
                    ? tr("photo.rejected", { reason: ph.rejection_reason ?? "" })
                    : tr(
                        ph.status === "approved"
                          ? "photo.approved"
                          : ph.scan_status === "pending"
                            ? "photo.scanning"
                            : "photo.pending",
                      )}
                </span>
                {ph.edit?.has_master ? (
                  <EditPhotoButton
                    photo={ph}
                    propertyId={s.id}
                    locale={locale}
                    coverId={photos[0]?.id}
                  />
                ) : (
                  <p className="text-small text-ink-muted">{tr("pe.notEditable.old")}</p>
                )}
                <select
                  aria-label={tr("oc.le.photoLabel")}
                  value={ph.label}
                  disabled={pending}
                  onChange={(e) =>
                    photoOp({
                      op: "photo",
                      photoId: ph.id,
                      label: e.target.value as Photo["label"],
                    })
                  }
                  className="h-11 rounded-control border border-line-input bg-surface px-1 text-small"
                >
                  {(["room", "bathroom", "food", "building", "other"] as const).map((l) => (
                    <option key={l} value={l}>
                      {tr(`photo.label.${l}`)}
                    </option>
                  ))}
                </select>
                {/* The same four controls on every tile, in the same places; ones that do not apply are disabled. */}
                <div className="mt-auto grid grid-cols-2 gap-1">
                  <button
                    type="button"
                    aria-label={tr("oc.le.moveEarlier")}
                    title={tr("oc.le.moveEarlier")}
                    disabled={pending || i === 0}
                    onClick={() => reorder(i, i - 1)}
                    className={tileBtn}
                  >
                    <Chevron dir="left" />
                  </button>
                  <button
                    type="button"
                    aria-label={tr("oc.le.moveLater")}
                    title={tr("oc.le.moveLater")}
                    disabled={pending || i === photos.length - 1}
                    onClick={() => reorder(i, i + 1)}
                    className={tileBtn}
                  >
                    <Chevron dir="right" />
                  </button>
                  <button
                    type="button"
                    disabled={pending || i === 0}
                    onClick={() => reorder(i, 0)}
                    className={`${tileBtn} col-span-2 text-ink`}
                  >
                    {i === 0 ? tr("oc.le.cover") : tr("oc.le.makeCover")}
                  </button>
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      window.confirm(tr("oc.le.deleteConfirm")) &&
                      photoOp({ op: "delete_photo", photoId: ph.id })
                    }
                    className={`${tileBtn} col-span-2 text-danger`}
                  >
                    {tr("oc.le.delete")}
                  </button>
                </div>
              </li>
            ))}
          </ul>
        </Card>

        <form
          className="flex flex-col gap-4"
          onSubmit={(e) => {
            e.preventDefault();
            save();
          }}
        >
          <Card title={tr("oc.le.details")}>
            <div className="grid grid-cols-1 gap-3 md:grid-cols-2">
              <label className={lbl}>
                <span className="font-medium">{tr("oc.le.name")}</span>
                <input
                  value={f.name}
                  required
                  minLength={3}
                  maxLength={80}
                  onChange={(e) => setF({ ...f, name: e.target.value })}
                  className={input}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("fact.type")}</span>
                <select
                  value={f.kind}
                  onChange={(e) => setF({ ...f, kind: e.target.value })}
                  className={input}
                >
                  {KINDS.map((k) => (
                    <option key={k} value={k}>
                      {tr(`kind.${k}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("fact.for")}</span>
                <select
                  value={f.gender_policy}
                  onChange={(e) => setF({ ...f, gender_policy: e.target.value })}
                  className={input}
                >
                  {(["girls", "boys", "coed"] as const).map((g) => (
                    <option key={g} value={g}>
                      {tr(`gender.${g}`)}
                    </option>
                  ))}
                </select>
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("oc.le.locality")}</span>
                <select
                  value={f.locality_slug}
                  onChange={(e) => setF({ ...f, locality_slug: e.target.value })}
                  className={input}
                >
                  {localities.map((l) => (
                    <option key={l.slug} value={l.slug}>
                      {locale === "te" && l.name_te ? l.name_te : l.name}
                    </option>
                  ))}
                </select>
              </label>
            </div>
            <label className={lbl}>
              <span className="font-medium">{tr("oc.le.description")}</span>
              <textarea
                rows={4}
                maxLength={2000}
                value={f.description}
                onChange={(e) => setF({ ...f, description: e.target.value })}
                className="rounded-control border border-line-input p-3"
              />
            </label>
            <label className={lbl}>
              <span className="font-medium">{tr("oc.le.address")}</span>
              <input
                value={f.address}
                required
                minLength={5}
                maxLength={300}
                onChange={(e) => setF({ ...f, address: e.target.value })}
                className={input}
              />
            </label>
            <div className="flex flex-wrap items-center gap-2">
              <span className={s.has_location || pin ? "text-available" : "text-warn-text"}>
                {s.has_location || pin ? `✓ ${tr("oc.le.pinSet")}` : tr("oc.le.noPin")}
              </span>
              <button
                type="button"
                className={btn.secondary}
                disabled={pending}
                onClick={() => start(async () => setPins(await geocodeAction(s.id, f.address)))}
              >
                {tr("oc.le.findOnMap")}
              </button>
            </div>
            {mapPins.length > 0 && (
              <MapCanvas
                pins={mapPins}
                label={tr("oc.le.mapLabel")}
                failedNote={tr("map.unavailable")}
                height={280}
                provider={mapsProvider}
                apiKey={mapsKey}
                onPick={pickPin}
              />
            )}
            {pins &&
              (pins.length === 0 ? (
                <p className="text-ink-muted">{tr("oc.le.noMatches")}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {pins.map((p) => (
                    <li key={`${p.lat},${p.lng}`}>
                      <label className={check}>
                        <input
                          type="radio"
                          name="pin"
                          className="size-5 accent-ink"
                          checked={pin?.lat === p.lat && pin?.lng === p.lng}
                          onChange={() => setPin({ lat: p.lat, lng: p.lng })}
                        />
                        {p.name}
                      </label>
                    </li>
                  ))}
                </ul>
              ))}
            <div className="grid grid-cols-1 gap-3 md:grid-cols-3">
              <label className={lbl}>
                <span className="font-medium">{tr("fact.notice")}</span>
                <input
                  inputMode="numeric"
                  value={f.notice_days}
                  onChange={(e) => setF({ ...f, notice_days: e.target.value.replace(/\D/g, "") })}
                  className={input}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("fact.gate")}</span>
                <input
                  type="time"
                  value={f.gate_closes_at}
                  onChange={(e) => setF({ ...f, gate_closes_at: e.target.value })}
                  className={input}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("oc.le.visitorsFrom")}</span>
                <input
                  type="time"
                  value={f.visitors_from}
                  onChange={(e) => setF({ ...f, visitors_from: e.target.value })}
                  className={input}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("oc.le.visitors")}</span>
                <input
                  type="time"
                  value={f.visitors_until}
                  onChange={(e) => setF({ ...f, visitors_until: e.target.value })}
                  className={input}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("fact.since")}</span>
                <input
                  inputMode="numeric"
                  maxLength={4}
                  value={f.operating_since}
                  onChange={(e) =>
                    setF({ ...f, operating_since: e.target.value.replace(/\D/g, "") })
                  }
                  className={input}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("oc.le.manager")}</span>
                <input
                  maxLength={40}
                  value={f.manager_display_name}
                  onChange={(e) => setF({ ...f, manager_display_name: e.target.value })}
                  className={input}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("oc.le.contact")}</span>
                <PrefixedInput
                  prefix="+91"
                  inputMode="tel"
                  value={f.contact_phone}
                  onChange={(e) => setF({ ...f, contact_phone: e.target.value })}
                />
              </label>
              <label className={lbl}>
                <span className="font-medium">{tr("oc.le.bookingAmount")}</span>
                <input
                  inputMode="numeric"
                  value={f.booking_amount}
                  onChange={(e) =>
                    setF({ ...f, booking_amount: e.target.value.replace(/\D/g, "") })
                  }
                  className={input}
                />
              </label>
            </div>
            <label className={check}>
              <input
                type="checkbox"
                className="size-5 accent-ink"
                checked={f.video_visits}
                onChange={(e) => setF({ ...f, video_visits: e.target.checked })}
              />
              {tr("oc.le.videoVisits")}
            </label>
          </Card>

          <Card title={tr("tab.amenities")}>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2 lg:grid-cols-3">
              {AMENITIES.map((a) => (
                <label key={a} className={check}>
                  <input
                    type="checkbox"
                    className="size-5 accent-ink"
                    checked={f.amenities.includes(a)}
                    onChange={() => setF({ ...f, amenities: toggle(f.amenities, a) })}
                  />
                  {tr(`amenity.${a}`)}
                </label>
              ))}
            </div>
            <b>{tr("oc.le.rentIncludes")}</b>
            <div className="flex flex-wrap gap-x-4">
              {INCLUDES.map((x) => (
                <label key={x} className={check}>
                  <input
                    type="checkbox"
                    className="size-5 accent-ink"
                    checked={f.rent_includes.includes(x)}
                    onChange={() => setF({ ...f, rent_includes: toggle(f.rent_includes, x) })}
                  />
                  {tr(`include.${x}`)}
                </label>
              ))}
            </div>
            <fieldset className="flex flex-col gap-1">
              <legend className="font-semibold">{tr("oc.le.electricity")}</legend>
              {ELECTRICITY.map((x) => (
                <label key={x} className={check}>
                  <input
                    type="radio"
                    name="electricity"
                    className="size-5 accent-ink"
                    checked={f.electricity === x}
                    onChange={() => setF({ ...f, electricity: x })}
                  />
                  {tr(`electricity.${x}`)}
                </label>
              ))}
              {f.electricity === "fixed" && (
                <label className={lbl}>
                  <span className="font-medium">{tr("oc.le.electricityFixed")}</span>
                  <input
                    inputMode="numeric"
                    value={f.electricity_fixed}
                    onChange={(e) =>
                      setF({ ...f, electricity_fixed: e.target.value.replace(/\D/g, "") })
                    }
                    className={input}
                  />
                </label>
              )}
              {f.electricity === "metered" && (
                <label className={lbl}>
                  <span className="font-medium">{tr("oc.le.electricityUnit")}</span>
                  <input
                    inputMode="decimal"
                    value={f.electricity_unit}
                    onChange={(e) =>
                      setF({ ...f, electricity_unit: e.target.value.replace(/[^\d.]/g, "") })
                    }
                    className={input}
                  />
                </label>
              )}
            </fieldset>
            <label className={check}>
              <input
                type="checkbox"
                className="size-5 accent-ink"
                checked={f.warden_on_site}
                onChange={(e) => setF({ ...f, warden_on_site: e.target.checked })}
              />
              {tr("oc.le.warden")}
            </label>
          </Card>

          <Card title={tr("menu.title")}>
            <label className={check}>
              <input
                type="checkbox"
                className="size-5 accent-ink"
                checked={f.food_included}
                onChange={(e) => setF({ ...f, food_included: e.target.checked })}
              />
              {tr("oc.le.foodIncluded")}
            </label>
            {f.food_included && (
              <>
                <div className="flex flex-wrap gap-x-4">
                  <span className="font-medium">{tr("oc.le.meals")}:</span>
                  {MEALS.map((m) => (
                    <label key={m} className={check}>
                      <input
                        type="checkbox"
                        className="size-5 accent-ink"
                        checked={f.meals.includes(m)}
                        onChange={() => setF({ ...f, meals: toggle(f.meals, m) })}
                      />
                      {tr(`meal.${m}`)}
                    </label>
                  ))}
                  <label className={check}>
                    <input
                      type="checkbox"
                      className="size-5 accent-ink"
                      checked={f.veg_only}
                      onChange={(e) => setF({ ...f, veg_only: e.target.checked })}
                    />
                    {tr("food.vegOnly")}
                  </label>
                </div>
                {/* Phones: one block per day (a wide table would scroll sideways); a table from md. */}
                <div className="flex flex-col gap-3 md:hidden">
                  {DAYS.map((d) => (
                    <fieldset
                      key={d}
                      className="flex flex-col gap-2 rounded-control bg-surface-subtle p-3"
                    >
                      <legend className="float-left font-semibold">{tr(`day.${d}`)}</legend>
                      {MEALS.filter((m) => f.meals.includes(m)).map((m) => (
                        <label key={m} className="clear-left flex flex-col gap-1">
                          <span className="text-small text-ink-muted">{tr(`meal.${m}`)}</span>
                          <input
                            maxLength={80}
                            value={menu[d]?.[m] ?? ""}
                            onChange={(e) =>
                              setMenu({
                                ...menu,
                                [d]: { ...menu[d], [m]: e.target.value || null },
                              })
                            }
                            className={input}
                          />
                        </label>
                      ))}
                    </fieldset>
                  ))}
                </div>
                <div className="hidden md:block">
                  <table className="data-table w-full">
                    <thead>
                      <tr className="text-left">
                        <th className="p-1">{tr("menu.day")}</th>
                        {MEALS.filter((m) => f.meals.includes(m)).map((m) => (
                          <th key={m} className="p-1">
                            {tr(`meal.${m}`)}
                          </th>
                        ))}
                      </tr>
                    </thead>
                    <tbody>
                      {DAYS.map((d) => (
                        <tr key={d}>
                          <th scope="row" className="p-1 text-left font-normal">
                            {tr(`day.${d}`)}
                          </th>
                          {MEALS.filter((m) => f.meals.includes(m)).map((m) => (
                            <td key={m} className="p-1">
                              <input
                                aria-label={`${tr(`day.${d}`)} · ${tr(`meal.${m}`)}`}
                                maxLength={80}
                                value={menu[d]?.[m] ?? ""}
                                onChange={(e) =>
                                  setMenu({
                                    ...menu,
                                    [d]: { ...menu[d], [m]: e.target.value || null },
                                  })
                                }
                                className="h-11 w-full rounded-control border border-line-input px-2"
                              />
                            </td>
                          ))}
                        </tr>
                      ))}
                    </tbody>
                  </table>
                </div>
              </>
            )}
          </Card>

          <TransitCard locale={locale} propertyId={s.id} points={transit} />

          <Card title={tr("tab.rules")}>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {RULES.map((r) => (
                <label key={r} className={check}>
                  <input
                    type="checkbox"
                    className="size-5 accent-ink"
                    checked={f.house_rules.includes(r)}
                    onChange={() => setF({ ...f, house_rules: toggle(f.house_rules, r) })}
                  />
                  {tr(`rule.${r}`)}
                </label>
              ))}
            </div>
          </Card>

          <Card title={tr("oc.q.hours")}>
            <p className="text-small text-ink-muted">{tr("oc.hours.help")}</p>
            {slots.map((h, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <label className={lbl}>
                  <span className="text-small">{tr("oc.hours.day")}</span>
                  <select
                    value={h.weekday}
                    onChange={(e) =>
                      setSlots(
                        slots.map((x, j) =>
                          j === i ? { ...x, weekday: Number(e.target.value) } : x,
                        ),
                      )
                    }
                    className="h-11 rounded-control border border-line-input bg-surface px-2"
                  >
                    {DAYS.map((d, n) => (
                      <option key={d} value={n + 1}>
                        {tr(`day.${d}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={lbl}>
                  <span className="text-small">{tr("oc.hours.from")}</span>
                  <input
                    type="time"
                    value={h.starts}
                    onChange={(e) =>
                      setSlots(
                        slots.map((x, j) => (j === i ? { ...x, starts: e.target.value } : x)),
                      )
                    }
                    className="h-11 rounded-control border border-line-input px-2"
                  />
                </label>
                <label className={lbl}>
                  <span className="text-small">{tr("oc.hours.to")}</span>
                  <input
                    type="time"
                    value={h.ends}
                    onChange={(e) =>
                      setSlots(slots.map((x, j) => (j === i ? { ...x, ends: e.target.value } : x)))
                    }
                    className="h-11 rounded-control border border-line-input px-2"
                  />
                </label>
                <button
                  type="button"
                  onClick={() => setSlots(slots.filter((_, j) => j !== i))}
                  className="min-h-11 text-danger"
                >
                  {tr("oc.mo.remove")}
                </button>
              </div>
            ))}
            <button
              type="button"
              onClick={() => setSlots([...slots, { weekday: 6, starts: "10:00", ends: "13:00" }])}
              className={`${btn.secondary} self-start`}
            >
              {tr("oc.hours.add")}
            </button>
          </Card>
          {msg && <Alert tone={msg.ok ? "ok" : "error"}>{msg.text}</Alert>}
          <button type="submit" disabled={pending} className={`${btn.primary} self-start`}>
            {tr("oc.le.save")}
          </button>
        </form>
      </div>

      <aside className="flex flex-col gap-4 xl:sticky xl:top-4 xl:w-[18.75rem]">
        <Card title={tr("oc.le.quality")}>
          <div
            className="h-2 rounded-chip bg-line"
            role="progressbar"
            aria-valuenow={score}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={tr("oc.le.quality")}
          >
            <div className="h-2 rounded-chip bg-accent" style={{ width: `${score}%` }} />
          </div>
          <span className="font-semibold">{tr("oc.le.qualityPercent", { percent: score })}</span>
          <ul className="flex flex-col gap-1 text-small">
            {quality.map(([k, ok]) => (
              <li key={k} className={ok ? "text-available" : "text-ink-muted"}>
                {ok ? "✓" : "•"} {tr(k)}
              </li>
            ))}
          </ul>
        </Card>
        <Card title={s.listed ? tr("oc.le.live") : tr("oc.le.hidden")}>
          {s.suspension_reason && (
            <p role="status" className="rounded-card bg-warn-bg p-3 text-warn-text">
              {tr("oc.le.suspended", { reason: s.suspension_reason })}
            </p>
          )}
          <a href={`/listing/${s.slug}`} target="_blank" rel="noreferrer" className={btn.secondary}>
            {tr("oc.le.preview")}
          </a>
          {isOwner && !s.suspension_reason && (
            <PublishButton locale={locale} propertyId={s.id} listed={s.listed} />
          )}
        </Card>
      </aside>
    </div>
  );
}

function PublishButton({
  locale,
  propertyId,
  listed,
}: {
  locale: Locale;
  propertyId: string;
  listed: boolean;
}) {
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [unverified, setUnverified] = useState(false);
  const [pending, start] = useTransition();
  const MISSING: Record<string, MessageKey> = {
    missing_rooms: "oc.le.missing.rooms",
    missing_photos: "oc.le.missing.photos",
    missing_location: "oc.le.missing.location",
    missing_owner_email: "oc.le.missing.ownerEmail",
  };
  return (
    <>
      <button
        type="button"
        disabled={pending}
        className={listed ? btn.secondary : btn.primary}
        onClick={() =>
          start(async () => {
            setError(null);
            setUnverified(false);
            const r = await ownerOp({ op: "publish", propertyId, listed: !listed });
            if (r.ok) router.refresh();
            else if (r.code === "email_not_verified") setUnverified(true);
            else
              setError(
                MISSING[r.code] ? t(locale, MISSING[r.code]!) : errorMessage(locale, r.code),
              );
          })
        }
      >
        {t(locale, listed ? "oc.le.unpublish" : "oc.le.publish")}
      </button>
      {error && (
        <p role="alert" className="text-small text-danger">
          {error}
        </p>
      )}
      {unverified && (
        <div role="alert" className="flex flex-col gap-1 text-small text-danger">
          <p>{errorMessage(locale, "email_not_verified")}</p>
          <ResendLink locale={locale} />
        </div>
      )}
    </>
  );
}

/** Transit points the database measured from the location: the owner can only confirm or hide each one. */
function TransitCard({
  locale,
  propertyId,
  points,
}: {
  locale: Locale;
  propertyId: string;
  points: OwnerTransitPoint[];
}) {
  const tr = (k: MessageKey, v?: Record<string, string | number>) => t(locale, k, v);
  const router = useRouter();
  const [error, setError] = useState<string | null>(null);
  const [pending, start] = useTransition();
  const review = (landmarkId: string, status: "confirmed" | "hidden") =>
    start(async () => {
      const r = await ownerOp({ op: "review_transit", propertyId, landmarkId, status });
      setError(r.ok ? null : errorMessage(locale, r.code));
      router.refresh();
    });
  return (
    <Card title={tr("oc.le.transit")}>
      <p className="text-small text-ink-muted">{tr("oc.le.transitHelp")}</p>
      {points.length === 0 ? (
        <p className="text-ink-muted">{tr("oc.le.transitNone")}</p>
      ) : (
        <ul className="flex flex-col divide-y divide-line">
          {points.map((p) => (
            <li
              key={p.landmark_id}
              className="flex flex-wrap items-center justify-between gap-2 py-2"
            >
              <span>
                <span className={p.status === "hidden" ? "text-ink-muted line-through" : ""}>
                  {(locale === "te" && p.name_te) || p.name} ·{" "}
                  {formatDistance(locale, p.distance_m)}
                </span>
                <span
                  className={`block text-small ${
                    p.status === "confirmed"
                      ? "text-available"
                      : p.status === "hidden"
                        ? "text-ink-muted"
                        : "text-warn-text"
                  }`}
                >
                  {tr(`oc.le.transit.${p.status}`)}
                </span>
              </span>
              <span className="flex flex-wrap gap-2">
                {p.status !== "confirmed" && (
                  <button
                    type="button"
                    disabled={pending}
                    className={btn.secondary}
                    onClick={() => review(p.landmark_id, "confirmed")}
                  >
                    {tr(p.status === "hidden" ? "oc.le.transitShow" : "oc.le.transitConfirm")}
                  </button>
                )}
                {p.status !== "hidden" && (
                  <button
                    type="button"
                    disabled={pending}
                    className={btn.secondary}
                    onClick={() => review(p.landmark_id, "hidden")}
                  >
                    {tr("oc.le.transitHide")}
                  </button>
                )}
              </span>
            </li>
          ))}
        </ul>
      )}
      {error && <Alert tone="error">{error}</Alert>}
    </Card>
  );
}

function Chevron({ dir }: { dir: "left" | "right" }) {
  return (
    <svg
      width="18"
      height="18"
      viewBox="0 0 24 24"
      aria-hidden="true"
      fill="none"
      stroke="currentColor"
      strokeWidth="2"
    >
      <path d={dir === "left" ? "M15 6l-6 6 6 6" : "M9 6l6 6-6 6"} />
    </svg>
  );
}

/** A re-edit of an approved photo: waiting (the current photo stays live) or rejected, with its reason. */
function PhotoNotes({ photo, locale }: { photo: Photo; locale: Locale }) {
  const e = photo.edit;
  if (e?.pending) return <p className="text-small text-warn-text">{t(locale, "pe.waiting")}</p>;
  if (e?.rejection_reason)
    return (
      <p className="text-small text-danger">
        {t(locale, "pe.reEditRejected", { reason: e.rejection_reason })}
      </p>
    );
  return null;
}
