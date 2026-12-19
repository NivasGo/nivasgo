/**
 * Android App Links (docs/adr/0024): lets https links to this domain open the NivasGo app. Lists the
 * production app's signing certificate fingerprints (ANDROID_CERT_SHA256, comma-separated: the Play
 * app signing key from Play Console → App integrity, plus the upload key). Without them nothing is
 * claimed (404) and links simply open in the browser.
 */
export const dynamic = "force-dynamic";

export function GET() {
  const prints = (process.env.ANDROID_CERT_SHA256 ?? "")
    .split(",")
    .map((x) => x.trim().toUpperCase())
    .filter((x) => /^([0-9A-F]{2}:){31}[0-9A-F]{2}$/.test(x));
  if (!prints.length) return new Response("Not found", { status: 404 });
  return Response.json([
    {
      relation: ["delegate_permission/common.handle_all_urls"],
      target: {
        namespace: "android_app",
        package_name: "com.nivasgo.app",
        sha256_cert_fingerprints: prints,
      },
    },
  ]);
}
