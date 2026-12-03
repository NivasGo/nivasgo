import { t, type Locale } from "@nivasgo/i18n";
import { WEB_SESSION, currentUser } from "@nivasgo/web-session";
import Link from "next/link";
import { logoutAction } from "@/app/login/actions";
import { ShortlistSync } from "@/components/ShortlistSync";

/** Header slot: "Login" for visitors, name + log out for logged-in users (server component). */
export async function UserMenu({ locale }: { locale: Locale }) {
  const user = await currentUser(WEB_SESSION);
  if (!user) {
    return (
      <Link
        href="/login"
        className="flex h-9 items-center rounded-chip bg-ink px-4 font-semibold text-surface no-underline hover:text-surface hover:bg-ink-hover"
      >
        {t(locale, "login")}
      </Link>
    );
  }
  return (
    <form action={logoutAction} className="flex items-center gap-3">
      <ShortlistSync />
      <Link href="/bookings" className="hidden min-h-11 items-center whitespace-nowrap md:flex">
        {t(locale, "bookingsAndVisits")}
      </Link>
      <Link href="/reviews" className="hidden min-h-11 items-center whitespace-nowrap lg:flex">
        {t(locale, "review.mine")}
      </Link>
      <Link href="/account" className="hidden min-h-11 items-center whitespace-nowrap md:flex">
        {t(locale, "account.title")}
      </Link>
      <span
        className="hidden whitespace-nowrap text-small text-ink-muted 2xl:inline"
        data-testid="logged-in-as"
      >
        {t(locale, "login.loggedInAs", { name: user.name ?? user.phone })}
      </span>
      <button
        type="submit"
        className="h-9 whitespace-nowrap rounded-control border border-line-input px-3 text-ink"
      >
        {t(locale, "logout")}
      </button>
    </form>
  );
}
