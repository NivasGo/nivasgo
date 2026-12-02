import { listProperties, propertyPhotos, type Photo } from "@nivasgo/api-client";
import { t, type Locale } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser, hasRole, sessionClient } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { redirect } from "next/navigation";
import { logoutAction } from "@/app/login/actions";
import { ApiStatus } from "@/components/ApiStatus";
import { LanguageSwitch } from "@/components/LanguageSwitch";
import { PhotoUploader } from "@/components/PhotoUploader";
import { getLocale } from "@/lib/locale";

export const metadata: Metadata = { title: "NivasGo Owner", robots: { index: false } };

function PhotoCard({ photo, locale }: { photo: Photo; locale: Locale }) {
  const status =
    photo.status === "rejected"
      ? t(locale, "photo.rejected", { reason: photo.rejection_reason ?? "" })
      : t(locale, photo.status === "approved" ? "photo.approved" : "photo.pending");
  return (
    <figure className="overflow-hidden rounded-card border border-line bg-ground">
      <div className="aspect-[4/3] bg-[#E9E7E1]">
        {photo.url && (
          // eslint-disable-next-line @next/next/no-img-element -- presigned/CDN URLs, not optimizable
          <img
            src={photo.url}
            alt={t(locale, `photo.label.${photo.label}`)}
            className="size-full object-cover"
          />
        )}
      </div>
      <figcaption className="flex items-center justify-between gap-2 px-3 py-2 text-caption">
        <span>{t(locale, `photo.label.${photo.label}`)}</span>
        <span
          className={
            photo.status === "approved"
              ? "text-available"
              : photo.status === "rejected"
                ? "text-danger"
                : "rounded-chip bg-warn-bg px-2 text-warn-text"
          }
        >
          {status}
        </span>
      </figcaption>
    </figure>
  );
}

// Owner console (shell + listing photos). Chrome follows docs/design/screens/owner/Dashboard.dc.html.
export default async function OwnerPage({
  searchParams,
}: {
  searchParams: Promise<{ p?: string }>;
}) {
  const locale = await getLocale();
  const user = await currentUser(WEB_SESSION);
  if (!user) redirect("/login?next=/owner");
  const isOperator = hasRole(user, "owner", "warden", "staff");
  const client = await sessionClient(WEB_SESSION);
  const properties = isOperator ? ((await listProperties({ client })).data ?? []) : [];
  const { p } = await searchParams;
  const selected = properties.find((x) => x.id === p) ?? properties[0];
  const photos = selected
    ? ((await propertyPhotos({ client, path: { property_id: selected.id } })).data ?? [])
    : [];
  const canUpload = hasRole(user, "owner", "warden");

  return (
    <div className="flex min-h-dvh flex-col bg-[#F6F5F1] md:flex-row">
      <nav
        aria-label="Owner console"
        className="flex flex-col gap-4 bg-teal-900 p-5 text-[#DCE9E6] md:w-60"
      >
        <div className="flex items-center gap-2">
          <span className="size-7 rounded-control bg-[#F2B35E]" aria-hidden />
          <b className="text-[18px] text-ground">NivasGo</b>
          <span className="text-[11px] text-[#9FC2BC]">Owner</span>
        </div>
        {properties.length > 0 && (
          <div className="flex flex-col gap-1">
            <span className="text-[11px] text-[#9FC2BC]">{t(locale, "owner.properties")}</span>
            {properties.map((x) => (
              <Link
                key={x.id}
                href={`/owner?p=${x.id}`}
                className={`rounded-control px-2.5 py-2 text-[13px] no-underline ${
                  x.id === selected?.id
                    ? "bg-[#1E524C] font-semibold text-ground"
                    : "text-[#DCE9E6]"
                }`}
              >
                {x.name}
                <span className="block text-[11px] text-[#9FC2BC]">{x.locality}</span>
              </Link>
            ))}
          </div>
        )}
      </nav>
      <main className="flex flex-1 flex-col gap-5 p-6 md:p-8">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <h1 className="text-[22px] font-bold">{t(locale, "owner.title")}</h1>
            <p className="text-caption text-ink-600" data-testid="logged-in-as">
              {t(locale, "login.loggedInAs", { name: user.name ?? user.phone })} ·{" "}
              {user.grants.map((g) => g.role).join(", ")}
            </p>
          </div>
          <div className="flex items-center gap-2">
            {hasRole(user, "owner", "warden") && (
              <Link
                href="/owner/requests"
                className="flex h-9 items-center rounded-control bg-teal-700 px-3 font-semibold text-ground no-underline hover:text-ground"
              >
                {t(locale, "owner.requestsTitle")}
              </Link>
            )}
            <LanguageSwitch current={locale} label={t(locale, "language.switch")} />
            <form action={logoutAction}>
              <button
                type="submit"
                className="h-9 rounded-control border border-line-input bg-ground px-3"
              >
                {t(locale, "logout")}
              </button>
            </form>
          </div>
        </div>
        <ApiStatus locale={locale} />
        {!isOperator && <p className="text-ink-600">{t(locale, "owner.noAccess")}</p>}
        {selected && (
          <section className="flex flex-col gap-3">
            <h2 className="text-[18px] font-bold">
              {t(locale, "owner.photos")} · {selected.name}
            </h2>
            {canUpload && <PhotoUploader propertyId={selected.id} locale={locale} />}
            <div className="grid grid-cols-2 gap-3 sm:grid-cols-3 lg:grid-cols-4">
              {photos.map((photo) => (
                <PhotoCard key={photo.id} photo={photo} locale={locale} />
              ))}
            </div>
          </section>
        )}
      </main>
    </div>
  );
}
