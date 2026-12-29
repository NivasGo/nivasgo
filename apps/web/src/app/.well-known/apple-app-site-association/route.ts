/**
 * iOS universal links (docs/adr/0024): which paths of this domain open the NivasGo app. Needs the Apple
 * team id (APPLE_TEAM_ID); without it nothing is claimed (404) and links open in the browser. Only these
 * paths: listings, Bookings & visits, owner screens, reviews, account, pay links, resident invites and password
 * reset. Keep in step with linkPaths in apps/mobile/app.config.ts (apps/mobile/test/app-links.test.ts).
 */
export const dynamic = "force-dynamic";

// Not /payment/*: the checkout opened from the app stays in the browser (it links back with nivasgo://).
const PATHS = [
  "/listing/*",
  "/pg/*",
  "/bookings",
  "/bookings/*",
  "/owner",
  "/owner/*",
  "/reviews",
  "/account",
  "/pay/*",
  "/i/*",
  "/reset-password",
];

export function GET() {
  const team = (process.env.APPLE_TEAM_ID ?? "").trim();
  if (!/^[A-Z0-9]{10}$/.test(team)) return new Response("Not found", { status: 404 });
  return Response.json({
    applinks: {
      details: [
        { appIDs: [`${team}.com.nivasgo.app`], components: PATHS.map((p) => ({ "/": p })) },
      ],
    },
  });
}
