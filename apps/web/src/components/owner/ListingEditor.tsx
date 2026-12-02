"use client";

import type { LocalitySummary, Photo, PropertySettings, VisitHours } from "@nivasgo/api-client";
import { errorMessage, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import { useRouter } from "next/navigation";
import { useState, useTransition } from "react";
import { geocodeAction, ownerOp } from "@/app/owner/actions";
import { PhotoUploader } from "@/components/PhotoUploader";
import { Alert, Card, btn, input } from "@/components/owner/ui";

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
const INCLUDES = ["food", "wifi", "housekeeping", "electricity", "water", "laundry"] as const;
type Menu = Partial<
  Record<(typeof DAYS)[number], Partial<Record<(typeof MEALS)[number], string | null>>>
>;

/** Listing & photos (docs/design/screens/owner/ListingEditor.dc.html). */
export function ListingEditor({
  locale,
  s,
  photos,
  hours,
  localities,
  isOwner,
}: {
  locale: Locale;
  s: PropertySettings;
  photos: Photo[];
  hours: VisitHours;
  localities: LocalitySummary[];
  isOwner: boolean;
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
  const [pending, start] = useTransition();
  const toggle = <T extends string>(list: T[], v: T) =>
    list.includes(v) ? list.filter((x) => x !== v) : [...list, v];

  const save = () =>
    start(async () => {
      setMsg(null);
      const phone = f.contact_phone.replace(/\D/g, "");
      const body = {
        name: f.name.trim(),
        kind: f.kind as "pg" | "hostel" | "coliving",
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
        notice_days: Number(f.notice_days || 30),
        operating_since: f.operating_since ? Number(f.operating_since) : null,
        manager_display_name: f.manager_display_name.trim() || null,
        rent_includes: f.rent_includes as never,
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

  return (
    <div className="flex flex-col gap-4 xl:flex-row xl:items-start">
      <div className="flex min-w-0 flex-1 flex-col gap-4">
        <Card title={tr("oc.le.photos", { count: photos.length })}>
          <p className="text-caption text-ink-600">{tr("oc.le.photosHelp")}</p>
          <PhotoUploader propertyId={s.id} locale={locale} />
          <ul className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
            {photos.map((ph, i) => (
              <li
                key={ph.id}
                className="flex flex-col gap-1 rounded-card-sm border border-line p-2"
              >
                <div className="relative aspect-[4/3] overflow-hidden rounded-control bg-photo-placeholder">
                  {ph.url && (
                    // eslint-disable-next-line @next/next/no-img-element -- CDN or short-lived preview
                    <img
                      src={ph.url}
                      alt={tr(`photo.label.${ph.label}` as MessageKey)}
                      className="size-full object-cover"
                    />
                  )}
                  {i === 0 && (
                    <span className="absolute left-1 top-1 rounded bg-ground px-1.5 text-[11px] font-semibold">
                      {tr("oc.le.cover")}
                    </span>
                  )}
                </div>
                <span
                  className={`text-caption ${ph.status === "approved" ? "text-available" : ph.status === "rejected" ? "text-danger" : "text-warn-text"}`}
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
                <select
                  aria-label={tr("owner.photos")}
                  value={ph.label}
                  disabled={pending}
                  onChange={(e) =>
                    photoOp({
                      op: "photo",
                      photoId: ph.id,
                      label: e.target.value as Photo["label"],
                    })
                  }
                  className="h-11 rounded-control border border-line-input bg-ground px-1 text-caption"
                >
                  {(["room", "bathroom", "food", "building", "other"] as const).map((l) => (
                    <option key={l} value={l}>
                      {tr(`photo.label.${l}`)}
                    </option>
                  ))}
                </select>
                <div className="flex flex-wrap gap-1">
                  {i > 0 && (
                    <button
                      type="button"
                      disabled={pending}
                      onClick={() => reorder(i, 0)}
                      className="min-h-11 text-caption text-teal-700"
                    >
                      {tr("oc.le.makeCover")}
                    </button>
                  )}
                  {i > 0 && (
                    <button
                      type="button"
                      aria-label={tr("oc.le.moveEarlier")}
                      disabled={pending}
                      onClick={() => reorder(i, i - 1)}
                      className="min-h-11 min-w-11 text-teal-700"
                    >
                      ←
                    </button>
                  )}
                  {i < photos.length - 1 && (
                    <button
                      type="button"
                      aria-label={tr("oc.le.moveLater")}
                      disabled={pending}
                      onClick={() => reorder(i, i + 1)}
                      className="min-h-11 min-w-11 text-teal-700"
                    >
                      →
                    </button>
                  )}
                  <button
                    type="button"
                    disabled={pending}
                    onClick={() =>
                      window.confirm(tr("oc.le.deleteConfirm")) &&
                      photoOp({ op: "delete_photo", photoId: ph.id })
                    }
                    className="min-h-11 text-caption text-danger"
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
                  {(["pg", "hostel", "coliving"] as const).map((k) => (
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
            {pins &&
              (pins.length === 0 ? (
                <p className="text-ink-600">{tr("oc.le.noMatches")}</p>
              ) : (
                <ul className="flex flex-col gap-1">
                  {pins.map((p) => (
                    <li key={`${p.lat},${p.lng}`}>
                      <label className={check}>
                        <input
                          type="radio"
                          name="pin"
                          className="size-5 accent-teal-700"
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
                <span className="flex items-center gap-2">
                  +91
                  <input
                    inputMode="tel"
                    value={f.contact_phone}
                    onChange={(e) => setF({ ...f, contact_phone: e.target.value })}
                    className={input}
                  />
                </span>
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
                className="size-5 accent-teal-700"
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
                    className="size-5 accent-teal-700"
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
                    className="size-5 accent-teal-700"
                    checked={f.rent_includes.includes(x)}
                    onChange={() => setF({ ...f, rent_includes: toggle(f.rent_includes, x) })}
                  />
                  {tr(`include.${x}`)}
                </label>
              ))}
            </div>
          </Card>

          <Card title={tr("menu.title")}>
            <label className={check}>
              <input
                type="checkbox"
                className="size-5 accent-teal-700"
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
                        className="size-5 accent-teal-700"
                        checked={f.meals.includes(m)}
                        onChange={() => setF({ ...f, meals: toggle(f.meals, m) })}
                      />
                      {tr(`meal.${m}`)}
                    </label>
                  ))}
                  <label className={check}>
                    <input
                      type="checkbox"
                      className="size-5 accent-teal-700"
                      checked={f.veg_only}
                      onChange={(e) => setF({ ...f, veg_only: e.target.checked })}
                    />
                    {tr("food.vegOnly")}
                  </label>
                </div>
                <div className="overflow-x-auto">
                  <table className="w-full min-w-[560px] border-collapse text-caption">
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

          <Card title={tr("tab.rules")}>
            <div className="grid grid-cols-1 gap-x-4 sm:grid-cols-2">
              {RULES.map((r) => (
                <label key={r} className={check}>
                  <input
                    type="checkbox"
                    className="size-5 accent-teal-700"
                    checked={f.house_rules.includes(r)}
                    onChange={() => setF({ ...f, house_rules: toggle(f.house_rules, r) })}
                  />
                  {tr(`rule.${r}`)}
                </label>
              ))}
            </div>
          </Card>

          <Card title={tr("oc.q.hours")}>
            <p className="text-caption text-ink-600">{tr("oc.hours.help")}</p>
            {slots.map((h, i) => (
              <div key={i} className="flex flex-wrap items-end gap-2">
                <label className={lbl}>
                  <span className="text-caption">{tr("oc.hours.day")}</span>
                  <select
                    value={h.weekday}
                    onChange={(e) =>
                      setSlots(
                        slots.map((x, j) =>
                          j === i ? { ...x, weekday: Number(e.target.value) } : x,
                        ),
                      )
                    }
                    className="h-11 rounded-control border border-line-input bg-ground px-2"
                  >
                    {DAYS.map((d, n) => (
                      <option key={d} value={n + 1}>
                        {tr(`day.${d}`)}
                      </option>
                    ))}
                  </select>
                </label>
                <label className={lbl}>
                  <span className="text-caption">{tr("oc.hours.from")}</span>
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
                  <span className="text-caption">{tr("oc.hours.to")}</span>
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

      <aside className="flex flex-col gap-4 xl:sticky xl:top-4 xl:w-[300px]">
        <Card title={tr("oc.le.quality")}>
          <div
            className="h-2 rounded-chip bg-line"
            role="progressbar"
            aria-valuenow={score}
            aria-valuemin={0}
            aria-valuemax={100}
            aria-label={tr("oc.le.quality")}
          >
            <div className="h-2 rounded-chip bg-marigold" style={{ width: `${score}%` }} />
          </div>
          <span className="font-semibold">{tr("oc.le.qualityPercent", { percent: score })}</span>
          <ul className="flex flex-col gap-1 text-caption">
            {quality.map(([k, ok]) => (
              <li key={k} className={ok ? "text-available" : "text-ink-700"}>
                {ok ? "✓" : "•"} {tr(k)}
              </li>
            ))}
          </ul>
        </Card>
        <Card title={s.listed ? tr("oc.le.live") : tr("oc.le.hidden")}>
          {s.suspension_reason && (
            <p role="status" className="rounded-card-sm bg-warn-bg p-3 text-warn-text">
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
            const r = await ownerOp({ op: "publish", propertyId, listed: !listed });
            if (r.ok) router.refresh();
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
        <p role="alert" className="text-caption text-danger">
          {error}
        </p>
      )}
    </>
  );
}
