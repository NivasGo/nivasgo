import { formatDate, formatPaise, t, type Locale, type MessageKey } from "@nivasgo/i18n";
import Link from "next/link";
import { amenityLabel } from "@/components/listing-text";
import { searchHref, type SearchQuery } from "@/lib/search";

type Chip = { label: string; href: string };

/**
 * The filters in use as removable chips ("Hostel ×", "₹6,000 – ₹9,000 ×", "Madhapur ×") and
 * "Clear all". Each chip is a link to the same search without that one filter.
 */
export function ActiveFilters({
  query,
  locale,
  near,
  placeName,
}: {
  query: SearchQuery;
  locale: Locale;
  near?: string;
  placeName: string | null;
}) {
  const base = { ...query, cursor: undefined };
  const without = (change: Partial<SearchQuery>, keepNear = true) =>
    searchHref({ ...base, ...change, near: keepNear ? near : undefined });
  const chips: Chip[] = [];
  const tr = (k: MessageKey, p?: Record<string, string | number>) => t(locale, k, p);

  if (placeName && (query.locality || query.landmark || query.lat != null || query.q)) {
    chips.push({
      label: query.q && !query.locality && !query.landmark ? `“${query.q}”` : placeName,
      href: without(
        { locality: undefined, landmark: undefined, lat: undefined, lng: undefined, q: undefined },
        false,
      ),
    });
  }
  if (query.kind)
    chips.push({ label: tr(`kind.${query.kind}`), href: without({ kind: undefined }) });
  if (query.gender)
    chips.push({ label: tr(`who.${query.gender}`), href: without({ gender: undefined }) });
  if (query.rent_min_paise != null || query.rent_max_paise != null) {
    const min = query.rent_min_paise != null ? formatPaise(query.rent_min_paise) : null;
    const max = query.rent_max_paise != null ? formatPaise(query.rent_max_paise) : null;
    chips.push({
      label:
        min && max
          ? tr("budget.range", { min, max })
          : max
            ? tr("budget.under", { max })
            : tr("budget.over", { min: min ?? "" }),
      href: without({ rent_min_paise: undefined, rent_max_paise: undefined }),
    });
  }
  for (const n of query.sharing ?? []) {
    chips.push({
      label:
        n === 1 ? tr("sharing.single") : n >= 4 ? tr("sharing.fourPlus") : tr("sharing.n", { n }),
      href: without({ sharing: (query.sharing ?? []).filter((x) => x !== n) }),
    });
  }
  if (query.ac) chips.push({ label: tr("room.ac"), href: without({ ac: undefined }) });
  if (query.attached_bath)
    chips.push({ label: tr("room.attachedBath"), href: without({ attached_bath: undefined }) });
  if (query.food)
    chips.push({
      label: tr(query.food === "included" ? "card.foodIncluded" : "card.noFood"),
      href: without({ food: undefined }),
    });
  if (query.veg_only)
    chips.push({ label: tr("food.vegOnly"), href: without({ veg_only: undefined }) });
  for (const a of query.amenities ?? []) {
    chips.push({
      label: amenityLabel(locale, a),
      href: without({ amenities: (query.amenities ?? []).filter((x) => x !== a) }),
    });
  }
  if (query.verified_only)
    chips.push({ label: tr("filters.verifiedOnly"), href: without({ verified_only: undefined }) });
  if (query.move_in)
    chips.push({
      label: `${tr("filters.moveIn")}: ${formatDate(locale, new Date(`${query.move_in}T00:00:00+05:30`))}`,
      href: without({ move_in: undefined }),
    });

  if (chips.length === 0) return null;
  return (
    <div
      role="group"
      aria-label={tr("filters.active")}
      // Phones: one sideways-scrolling line (a wrapped "Clear all" sat alone on its own line), wrapping from md up.
      className="flex items-center gap-2 overflow-x-auto pr-8 [scrollbar-width:none] md:flex-wrap md:overflow-visible md:pr-0 [mask-image:linear-gradient(to_right,black_calc(100%-2rem),transparent)] md:[mask-image:none]"
    >
      {chips.map((c) => (
        <Link
          key={c.href + c.label}
          href={c.href}
          aria-label={tr("filters.remove", { filter: c.label })}
          className="flex h-11 shrink-0 items-center gap-1.5 whitespace-nowrap rounded-chip border border-line-input md:h-9 bg-surface pl-3.5 pr-2.5 text-small font-medium text-ink no-underline hover:bg-surface-subtle"
        >
          {c.label}
          <svg
            width="14"
            height="14"
            viewBox="0 0 24 24"
            aria-hidden="true"
            fill="none"
            stroke="currentColor"
            strokeWidth="2.2"
          >
            <path d="M6 6l12 12M18 6L6 18" />
          </svg>
        </Link>
      ))}
      <Link
        href={searchHref({ city: query.city, sort: query.sort })}
        className="flex min-h-11 shrink-0 items-center whitespace-nowrap px-2 text-small font-semibold text-ink md:min-h-9"
      >
        {tr("filters.clear")}
      </Link>
    </div>
  );
}
