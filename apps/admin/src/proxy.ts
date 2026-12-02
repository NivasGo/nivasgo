import { ADMIN_SESSION } from "@nivasgo/web-session";
import { createSessionProxy } from "@nivasgo/web-session/proxy";

// Refreshes the session (httpOnly cookies) before pages render. See packages/web-session.
export const proxy = createSessionProxy(ADMIN_SESSION, "admin");

export const config = {
  matcher: ["/((?!_next/static|_next/image|favicon.ico|.*\\.(?:png|jpg|jpeg|webp|svg|ico)$).*)"],
};
