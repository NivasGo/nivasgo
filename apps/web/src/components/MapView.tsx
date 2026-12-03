import "server-only";
import type { ComponentProps } from "react";
import { MapCanvas } from "@/components/MapCanvas";

export type { MapCircle, MapPin } from "@/components/MapCanvas";

/**
 * Map with locality-level pins and approximate-area circles (never exact property points).
 *
 * MAPS_PROVIDER (google | ola | mappls; the same vendor as the API's MAPS_PROVIDER) and MAPS_BROWSER_KEY
 * (a browser key restricted to our domains) are read here, on the server, per request, and passed to the
 * browser as props. They are deliberately not NEXT_PUBLIC_* variables: those are inlined at build time,
 * and the web image is built once and promoted from staging to production.
 */
export function MapView(props: Omit<ComponentProps<typeof MapCanvas>, "provider" | "apiKey">) {
  return (
    <MapCanvas
      {...props}
      provider={process.env.MAPS_PROVIDER ?? ""}
      apiKey={process.env.MAPS_BROWSER_KEY ?? ""}
    />
  );
}
