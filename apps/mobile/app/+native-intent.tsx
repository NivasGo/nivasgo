import { appPathFor, webHostOf } from "@/links";

const WEB_HOST = webHostOf(process.env.EXPO_PUBLIC_WEB_URL);

/**
 * Links that open the app (https://<web domain>/…, nivasgo://…) land on the matching screen
 * (src/links.ts, docs/adr/0024). Other paths on our domain open the home screen; anything else (e.g. the
 * development client's own launch link) is left to the router.
 */
export function redirectSystemPath({ path }: { path: string; initial: boolean }): string {
  return appPathFor({ url: path }, WEB_HOST) ?? path;
}
