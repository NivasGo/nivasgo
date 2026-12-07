import { redirect } from "next/navigation";

/** Team is now the Logins part of Staff & logins (Srini, 2026-12-07); old links and bookmarks land there. */
export default function TeamPage(): never {
  redirect("/owner/staff#logins");
}
