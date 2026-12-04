import { photoQueue } from "@nivasgo/api-client";
import { t } from "@nivasgo/i18n";
import { approvePhotoAction, rejectPhotoAction } from "@/app/actions";
import { AdminShell } from "@/components/AdminShell";
import { Empty, ReasonForm, btn } from "@/components/ui";
import { adminPage, errorCode } from "@/lib/admin";

/** Listing and review photos waiting for moderation (private previews, link valid 5 minutes). */
export default async function PhotosPage({
  searchParams,
}: {
  searchParams: Promise<{ error?: string }>;
}) {
  const { user, locale, client } = await adminPage("/photos");
  const queue = (await photoQueue({ client })).data?.items ?? [];
  return (
    <AdminShell
      locale={locale}
      user={user}
      current="/photos"
      title={t(locale, "admin.photoQueue")}
      error={errorCode((await searchParams).error)}
    >
      {queue.length === 0 && <Empty locale={locale} />}
      <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {queue.map((photo) => (
          <article
            key={photo.id}
            className="overflow-hidden rounded-card border border-line bg-surface"
          >
            {photo.url && (
              // eslint-disable-next-line @next/next/no-img-element -- short-lived presigned preview
              <img
                src={photo.url}
                alt={t(locale, `photo.label.${photo.label}`)}
                className="aspect-[4/3] w-full object-cover"
              />
            )}
            <div className="flex flex-col gap-2 p-3">
              <span className="text-small text-ink-muted">
                {t(locale, `photo.label.${photo.label}`)} · {photo.width}×{photo.height} WebP
              </span>
              <form action={approvePhotoAction.bind(null, photo.id)}>
                <button type="submit" className={`${btn.primary} w-full`}>
                  {t(locale, "approve")}
                </button>
              </form>
              <ReasonForm
                action={rejectPhotoAction.bind(null, photo.id)}
                locale={locale}
                label="reject.reason"
                button="reject"
              />
            </div>
          </article>
        ))}
      </div>
    </AdminShell>
  );
}
