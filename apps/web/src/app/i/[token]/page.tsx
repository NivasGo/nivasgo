import { getInviteLink } from "@nivasgo/api-client";
import { formatDayMonth, t } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser } from "@nivasgo/web-session";
import type { Metadata } from "next";
import Link from "next/link";
import { PublicShell } from "@/components/PublicShell";
import { liveClient } from "@/lib/api";
import { getLocale } from "@/lib/locale";
import { getCity } from "@/lib/site";
import { acceptInviteAction } from "./actions";
import { AcceptInvite } from "./AcceptInvite";

export async function generateMetadata(): Promise<Metadata> {
  const locale = await getLocale();
  // The token is a credential: never indexed, never sent on as a referrer.
  return {
    title: t(locale, "invite.page.title"),
    robots: { index: false, follow: false },
    referrer: "no-referrer",
  };
}

const TOKEN = /^[A-Za-z0-9_-]{32,64}$/;
const button =
  "flex h-12 w-full items-center justify-center rounded-chip px-5 text-body font-semibold no-underline";

/**
 * An invite link (Srini's spec, 17 Dec 2026; docs/adr/0036 §7), shared by the owner on WhatsApp or scanned from the
 * QR. Shows only the property's public name and what accepting gives; signed out it offers Sign up / Log in, which
 * come back here; signed in, Accept invite links the account.
 */
export default async function InvitePage({ params }: { params: Promise<{ token: string }> }) {
  const { token } = await params;
  const locale = await getLocale();
  const link = TOKEN.test(token)
    ? (await getInviteLink({ client: await liveClient(), path: { token } })).data
    : undefined;
  const user = link?.status === "active" ? await currentUser(WEB_SESSION) : null;
  const here = `/i/${token}`;
  const property = link?.property_name ?? t(locale, "invite.page.propertyFallback");
  const accept = async (agree: boolean) => {
    "use server";
    return acceptInviteAction(token, agree, locale);
  };

  return (
    <PublicShell locale={locale} city={await getCity()} passwordPrompt={false}>
      <div className="mx-auto flex max-w-[30rem] flex-col gap-4 px-4 py-10">
        <h1 className="type-h1">{t(locale, "invite.page.title")}</h1>
        {!link || link.status !== "active" ? (
          <section
            role="status"
            data-testid="invite-gone"
            className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5"
          >
            <h2 className="type-h3">{t(locale, "invite.page.goneTitle")}</h2>
            <p className="text-ink-muted">{t(locale, "invite.page.goneBody")}</p>
          </section>
        ) : (
          <>
            <div className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5">
              <b className="text-lead">{property}</b>
              <p>
                {link.kind === "resident"
                  ? t(locale, "invite.page.resident", { property })
                  : t(locale, "invite.page.team", {
                      property,
                      role: link.role ? t(locale, `role.${link.role}`) : "",
                    })}
              </p>
              {link.expires_at && (
                <span className="text-small text-ink-muted">
                  {t(locale, "invite.validTill", { date: formatDayMonth(locale, link.expires_at) })}
                </span>
              )}
            </div>
            {link.consent_needed && (
              <section
                data-testid="invite-notice"
                aria-labelledby="invite-notice-title"
                className="flex flex-col gap-2 rounded-card border border-line bg-surface p-5"
              >
                <h2 id="invite-notice-title" className="type-h3">
                  {t(locale, "invite.page.noticeTitle")}
                </h2>
                <p>{t(locale, "invite.page.notice", { property })}</p>
                <Link href="/legal/privacy" prefetch={false} className="min-h-11 content-center">
                  {t(locale, "invite.page.noticeLink")}
                </Link>
              </section>
            )}
            {user ? (
              <>
                <p className="text-ink-muted">
                  {t(locale, "invite.page.signedInAs", { name: user.name ?? user.email ?? "" })}
                </p>
                <AcceptInvite
                  locale={locale}
                  accept={accept}
                  consentNeeded={link.consent_needed === true}
                />
              </>
            ) : (
              <>
                <p className="text-ink-muted">{t(locale, "invite.page.how")}</p>
                <Link
                  href={`/signup?next=${encodeURIComponent(here)}`}
                  prefetch={false}
                  data-testid="invite-signup"
                  className={`${button} bg-ink text-surface hover:bg-ink-hover hover:text-surface`}
                >
                  {t(locale, "signup")}
                </Link>
                <Link
                  href={`/login?next=${encodeURIComponent(here)}`}
                  prefetch={false}
                  data-testid="invite-login"
                  className={`${button} border border-line-input bg-surface text-ink`}
                >
                  {t(locale, "login")}
                </Link>
              </>
            )}
          </>
        )}
      </div>
    </PublicShell>
  );
}
